import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useAnswerAssistant } from '@workspace/api-client-react';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Check,
  ChevronDown,
  Command,
  Menu,
  MessageSquare,
  MoreHorizontal,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { makeId, useGrokweStore, type ChatMessage, type ChatThread, type MessageRole } from '@/hooks/use-grokwe-store';

function shortDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return 'Bugün';
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return 'Dün';
  return new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'short' }).format(date);
}

function providerError(error: unknown) {
  const candidate = error as {
    message?: string;
    response?: { data?: { error?: string } };
    data?: { error?: string };
    status?: number;
  } | null;
  const detail = candidate?.response?.data?.error || candidate?.data?.error || candidate?.message || '';
  if (/openai api anahtarı|api anahtarı sunucuda/i.test(detail)) {
    return 'OpenAI API anahtarı sunucuda ayarlı değil. Sunucu ortam değişkenlerine OPENAI_API_KEY ekleyip API sunucusunu yeniden başlatın.';
  }
  if (/credit_balance_exhausted|insufficient_quota|kredi bakiyesi|kullanım kotası/i.test(detail)) {
    return 'OpenAI API kredisi veya proje kullanım kotası dolmuş. OpenAI hesabının Billing ve Limits ayarlarını kontrol edip yeniden deneyin.';
  }
  if (candidate?.status === 401 || /invalid_api_key|geçersiz veya devre dışı/i.test(detail)) {
    return 'OpenAI API anahtarı geçersiz veya devre dışı. Replit Secrets içindeki OPENAI_API_KEY değerini kontrol edin.';
  }
  if (/rate_limit_exceeded/i.test(detail)) {
    return 'OpenAI istek sınırına ulaşıldı. Biraz bekleyip tekrar deneyin.';
  }
  if (/503|service unavailable/i.test(detail)) return 'Asistan şu an yanıt veremiyor. Biraz sonra yeniden deneyebilirsin.';
  if (/failed to fetch|network|fetch/i.test(detail)) return 'Bağlantı kurulamadı. İnternetini kontrol edip yeniden deneyebilirsin.';
  return 'Yanıt alınırken bir sorun oluştu. İstersen yeniden deneyebilirsin.';
}

function createChat(): ChatThread {
  const now = new Date().toISOString();
  return { id: makeId(), title: 'Yeni sohbet', messages: [], updatedAt: now };
}

function groupChats(chats: ChatThread[]) {
  const sorted = [...chats].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const groups = new Map<string, ChatThread[]>();
  sorted.forEach((chat) => {
    const group = shortDate(chat.updatedAt);
    groups.set(group, [...(groups.get(group) ?? []), chat]);
  });
  return Array.from(groups.entries());
}

export default function Home() {
  const { store, setStore } = useGrokweStore();
  const answerAssistant = useAnswerAssistant();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [noteDraft, setNoteDraft] = useState('');
  const [editingNote, setEditingNote] = useState<number | null>(null);
  const [editingValue, setEditingValue] = useState('');
  const [pendingChatId, setPendingChatId] = useState<string | null>(null);
  const [errorByChat, setErrorByChat] = useState<Record<string, string>>({});
  const [retryByChat, setRetryByChat] = useState<Record<string, { message: string; history: ChatMessage[] }>>({});
  const [menuChatId, setMenuChatId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ kind: 'chat'; id: string } | { kind: 'note'; index: number } | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);

  const activeChat = useMemo(
    () => store.chats.find((chat) => chat.id === store.activeId) ?? null,
    [store.chats, store.activeId],
  );
  const chatGroups = useMemo(() => groupChats(store.chats), [store.chats]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [activeChat?.messages.length, pendingChatId]);

  const updateChat = (chatId: string, transform: (chat: ChatThread) => ChatThread) => {
    setStore((current) => ({
      ...current,
      chats: current.chats.map((chat) => chat.id === chatId ? transform(chat) : chat),
    }));
  };

  const requestAnswer = async (chatId: string, message: string, history: ChatMessage[]) => {
    setPendingChatId(chatId);
    setErrorByChat((current) => {
      const next = { ...current };
      delete next[chatId];
      return next;
    });
    try {
      const result = await answerAssistant.mutateAsync({
        data: {
          message,
          history: history.slice(-30).map(({ role, content }) => ({ role, content })),
          notes: store.notesInContext ? store.notes.slice(-50) : [],
        },
      });
      const assistantMessage: ChatMessage = {
        id: makeId(),
        role: 'assistant',
        content: result.answer,
        createdAt: new Date().toISOString(),
      };
      updateChat(chatId, (chat) => ({
        ...chat,
        messages: [...chat.messages, assistantMessage],
        updatedAt: assistantMessage.createdAt,
      }));
      setRetryByChat((current) => {
        const next = { ...current };
        delete next[chatId];
        return next;
      });
    } catch (error) {
      setErrorByChat((current) => ({ ...current, [chatId]: providerError(error) }));
      setRetryByChat((current) => ({ ...current, [chatId]: { message, history } }));
    } finally {
      setPendingChatId((current) => current === chatId ? null : current);
    }
  };

  const startNewChat = () => {
    const chat = createChat();
    setStore((current) => ({ ...current, chats: [chat, ...current.chats], activeId: chat.id }));
    setDraft('');
    setMobileNavOpen(false);
    setErrorByChat((current) => {
      const next = { ...current };
      delete next[chat.id];
      return next;
    });
    window.setTimeout(() => composerRef.current?.focus(), 60);
  };

  const chooseChat = (chatId: string) => {
    setStore((current) => ({ ...current, activeId: chatId }));
    setMobileNavOpen(false);
    setMenuChatId(null);
  };

  const deleteChat = (chatId: string) => {
    setStore((current) => {
      const remaining = current.chats.filter((chat) => chat.id !== chatId);
      const activeId = current.activeId === chatId ? remaining[0]?.id ?? null : current.activeId;
      return { ...current, chats: remaining, activeId };
    });
    setErrorByChat((current) => {
      const next = { ...current };
      delete next[chatId];
      return next;
    });
    setRetryByChat((current) => {
      const next = { ...current };
      delete next[chatId];
      return next;
    });
    setMenuChatId(null);
  };

  const sendMessage = async (event?: FormEvent) => {
    event?.preventDefault();
    const message = draft.trim();
    if (!message || pendingChatId) return;
    let chat = activeChat;
    if (!chat) {
      chat = createChat();
      setStore((current) => ({ ...current, chats: [chat!, ...current.chats], activeId: chat!.id }));
    }
    const chatId = chat.id;
    const history = chat.messages;
    const userMessage: ChatMessage = {
      id: makeId(),
      role: 'user',
      content: message,
      createdAt: new Date().toISOString(),
    };
    const nextMessages = [...history, userMessage];
    updateChat(chatId, (current) => ({
      ...current,
      title: current.messages.length ? current.title : message.replace(/\s+/g, ' ').slice(0, 48) || 'Yeni sohbet',
      messages: nextMessages,
      updatedAt: userMessage.createdAt,
    }));
    setDraft('');
    if (composerRef.current) composerRef.current.style.height = 'auto';
    await requestAnswer(chatId, message, history);
  };

  const retryAnswer = async (chatId: string) => {
    const retry = retryByChat[chatId];
    if (!retry || pendingChatId) return;
    await requestAnswer(chatId, retry.message, retry.history);
  };

  const addNote = (event: FormEvent) => {
    event.preventDefault();
    const value = noteDraft.trim();
    if (!value) return;
    setStore((current) => ({ ...current, notes: [...current.notes, value].slice(0, 50) }));
    setNoteDraft('');
  };

  const saveEditedNote = (index: number) => {
    const value = editingValue.trim();
    if (value) setStore((current) => ({
      ...current,
      notes: current.notes.map((note, noteIndex) => noteIndex === index ? value : note),
    }));
    setEditingNote(null);
    setEditingValue('');
  };

  const deleteNote = (index: number) => {
    setStore((current) => ({ ...current, notes: current.notes.filter((_, noteIndex) => noteIndex !== index) }));
    if (editingNote === index) setEditingNote(null);
  };

  const onComposerKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void sendMessage();
    }
  };

  const activeError = activeChat ? errorByChat[activeChat.id] : undefined;
  const isActivePending = activeChat?.id === pendingChatId;

  return (
    <main className="app-shell" data-testid="grokwe-app">
      <div className="noise-layer" aria-hidden="true" />
      {mobileNavOpen && <button aria-label="Menüyü kapat" className="mobile-scrim" onClick={() => setMobileNavOpen(false)} data-testid="button-close-navigation" />}
      <aside className={`sidebar ${mobileNavOpen ? 'sidebar-open' : ''}`} data-testid="navigation-sidebar">
        <div className="brand-row">
          <div className="brand-mark" aria-hidden="true"><span /><span /><span /></div>
          <div className="brand-name">grokwe<span>.</span></div>
          <button className="icon-button mobile-close" aria-label="Menüyü kapat" onClick={() => setMobileNavOpen(false)} data-testid="button-close-sidebar">
            <X size={18} />
          </button>
        </div>
        <div className="brand-caption">kendine ait bir alan</div>

        <button className="new-chat-button" onClick={startNewChat} data-testid="button-new-chat">
          <Plus size={17} strokeWidth={1.8} />
          <span>Yeni sohbet</span>
          <span className="shortcut"><Command size={11} /> K</span>
        </button>

        <div className="history-heading">
          <span>SOHBETLER</span>
          <span className="history-count" data-testid="text-chat-count">{store.chats.length || '—'}</span>
        </div>
        <div className="chat-history" data-testid="chat-history">
          {chatGroups.length ? chatGroups.map(([group, chats]) => (
            <section className="history-group" key={group}>
              <div className="history-date">{group}</div>
              {chats.map((chat) => (
                <div className={`history-item-wrap ${store.activeId === chat.id ? 'selected' : ''}`} key={chat.id}>
                  <button className="history-item" onClick={() => chooseChat(chat.id)} data-testid={`button-select-chat-${chat.id}`}>
                    <MessageSquare size={15} strokeWidth={1.7} />
                    <span>{chat.title}</span>
                  </button>
                  <button className="history-more" aria-label={`${chat.title} sohbet seçenekleri`} onClick={() => setMenuChatId(menuChatId === chat.id ? null : chat.id)} data-testid={`button-chat-menu-${chat.id}`}>
                    <MoreHorizontal size={17} />
                  </button>
                  {menuChatId === chat.id && (
                    <div className="chat-menu" data-testid={`menu-chat-${chat.id}`}>
                      <button onClick={() => { setDeleteTarget({ kind: 'chat', id: chat.id }); setMenuChatId(null); }} data-testid={`button-delete-chat-${chat.id}`}><Trash2 size={14} /> Sohbeti sil</button>
                    </div>
                  )}
                </div>
              ))}
            </section>
          )) : (
            <div className="history-empty" data-testid="empty-chat-history">
              <div className="empty-orbit"><MessageSquare size={17} /></div>
              <p>Henüz bir sohbet yok.</p>
              <span>İlk konuşman burada kalır.</span>
            </div>
          )}
        </div>

        <div className="sidebar-bottom">
          <div className="privacy-seal"><span className="privacy-dot" /> Bu alan yalnızca bu cihazda</div>
          <button className="memory-shortcut" onClick={() => { setNotesOpen(true); setMobileNavOpen(false); }} data-testid="button-open-memory-sidebar">
            <span className="memory-icon"><BookOpen size={16} /></span>
            <span className="memory-shortcut-copy"><b>Kişisel notlar</b><small>{store.notes.length} not · sana özel</small></span>
            <ArrowDown size={14} className="memory-arrow" />
          </button>
          <div className="sidebar-signoff"><span>TR</span><span>Grokwe · kişisel asistanın</span></div>
        </div>
      </aside>

      <section className="conversation-column">
        <header className="topbar">
          <div className="topbar-leading">
            <button className="icon-button mobile-menu" aria-label="Sohbet geçmişini aç" onClick={() => setMobileNavOpen(true)} data-testid="button-open-navigation">
              <Menu size={19} />
            </button>
            <div className="topbar-context">
              <span className="context-kicker">KİŞİSEL ASİSTAN</span>
              <span className="context-title">{activeChat?.title ?? 'Yeni sohbet'}</span>
            </div>
          </div>
          <div className="topbar-actions">
            <div className="connection-status"><span /> kişisel alanın</div>
            <button className={`notes-trigger ${notesOpen ? 'notes-trigger-active' : ''}`} onClick={() => setNotesOpen(!notesOpen)} data-testid="button-toggle-notes">
              <BookOpen size={16} />
              <span>Notlar</span>
              {store.notes.length > 0 && <span className="notes-count">{store.notes.length}</span>}
            </button>
          </div>
        </header>

        <div className={`conversation-scroll ${activeChat?.messages.length ? 'has-messages' : ''}`} data-testid="conversation-view">
          {activeChat?.messages.length ? (
            <div className="message-list">
              <div className="date-divider"><span />{shortDate(activeChat.messages[0].createdAt)}<span /></div>
              {activeChat.messages.map((message, index) => (
                <article className={`message-row ${message.role === 'user' ? 'message-user' : 'message-assistant'} fade-in`} key={message.id} data-testid={`message-${message.role}-${message.id}`}>
                  {message.role === 'assistant' && <div className="assistant-avatar"><span /><span /><span /></div>}
                  <div className="message-body">
                    {message.role === 'assistant' && <div className="message-byline">Grokwe <span>·</span> <time>{new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit' }).format(new Date(message.createdAt))}</time></div>}
                    <div className="message-content">{message.content}</div>
                    {message.role === 'user' && <time className="user-time">{new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit' }).format(new Date(message.createdAt))}</time>}
                  </div>
                  {message.role === 'user' && <div className="user-avatar" aria-label="Sen">S</div>}
                  {index === activeChat.messages.length - 1 && message.role === 'user' && isActivePending && <span className="sr-only" data-testid="status-assistant-loading">Asistan yanıt yazıyor</span>}
                </article>
              ))}
              {isActivePending && (
                <div className="message-row message-assistant fade-in" data-testid="status-assistant-loading">
                  <div className="assistant-avatar"><span /><span /><span /></div>
                  <div className="thinking-block">
                    <span className="message-byline">Grokwe <span>·</span> düşünüyor</span>
                    <div className="thinking-dots"><i /><i /><i /></div>
                  </div>
                </div>
              )}
              {activeError && (
                <div className="error-notice fade-in" role="alert" data-testid="status-api-error">
                  <div className="error-mark">!</div>
                  <div className="error-copy"><strong>Yanıt gönderilemedi</strong><span>{activeError}</span></div>
                  <button onClick={() => activeChat && void retryAnswer(activeChat.id)} disabled={!!pendingChatId} data-testid="button-retry-answer">Yeniden dene</button>
                </div>
              )}
              <div ref={messagesEndRef} />
            </div>
          ) : (
            <div className="welcome fade-in" data-testid="empty-conversation">
              <div className="welcome-emblem"><div className="emblem-ring ring-one" /><div className="emblem-ring ring-two" /><div className="emblem-core"><span /><span /><span /></div><div className="emblem-star"><Sparkles size={12} /></div></div>
              <p className="welcome-eyebrow">BURADAYIM, ACELEMİZ YOK</p>
              <h1>Merhaba.<br /><em>Nereden</em> başlayalım?</h1>
              <p className="welcome-description">Aklındaki soruyu sorabilir, günün içinden bir şeyi anlatabilir ya da sadece düşüncelerini toparlayabilirsin.</p>
              <div className="suggestions" data-testid="suggestion-list">
                <button onClick={() => setDraft('Bugün kafamı kurcalayan bir şeyi konuşmak istiyorum.')} data-testid="button-suggestion-talk"><span className="suggestion-index">01</span><span>Bir konuyu birlikte düşüneyim</span><ArrowUp size={14} /></button>
                <button onClick={() => setDraft('Bu hafta için daha dengeli bir plan yapmama yardım eder misin?')} data-testid="button-suggestion-plan"><span className="suggestion-index">02</span><span>Haftama biraz düzen vereyim</span><ArrowUp size={14} /></button>
                <button onClick={() => setDraft('Aklımdakileri anlatacağım. Bana doğru soruları sor.')} data-testid="button-suggestion-reflect"><span className="suggestion-index">03</span><span>Aklımdakileri biraz açayım</span><ArrowUp size={14} /></button>
              </div>
              <div className="welcome-private"><span /> Bu konuşmalar bu tarayıcıda saklanır</div>
            </div>
          )}
        </div>

        <div className="composer-wrap">
          {store.notesInContext && store.notes.length > 0 && (
            <button className="context-chip" onClick={() => setNotesOpen(true)} data-testid="button-context-notes">
              <BookOpen size={12} /> {store.notes.length} kişisel not bağlamda <ChevronDown size={12} />
            </button>
          )}
          <form className="composer" onSubmit={(event) => void sendMessage(event)} data-testid="form-message-composer">
            <textarea
              ref={composerRef}
              value={draft}
              onChange={(event) => {
                setDraft(event.target.value);
                event.currentTarget.style.height = 'auto';
                event.currentTarget.style.height = `${Math.min(event.currentTarget.scrollHeight, 180)}px`;
              }}
              onKeyDown={onComposerKeyDown}
              placeholder="Aklından ne geçiyor?"
              rows={1}
              maxLength={12000}
              aria-label="Mesajını yaz"
              disabled={!!pendingChatId}
              data-testid="input-message"
            />
            <button className={`send-button ${draft.trim() ? 'send-ready' : ''}`} type="submit" disabled={!draft.trim() || !!pendingChatId} aria-label="Mesajı gönder" data-testid="button-send-message">
              <ArrowUp size={18} strokeWidth={2.1} />
            </button>
          </form>
          <div className="composer-footnote"><span>Enter ile gönder</span><span className="footnote-divider" /><span>Shift + Enter ile yeni satır</span><span className="footnote-right"><Sparkles size={11} /> yavaşça, birlikte</span></div>
        </div>
      </section>

      <aside className={`notes-panel ${notesOpen ? 'notes-panel-open' : ''}`} data-testid="personal-notes-panel">
        <div className="notes-panel-head">
          <div>
            <div className="panel-eyebrow"><span className="panel-ornament" /> HAFIZA ALANI</div>
            <h2>Kişisel notlar</h2>
            <p>Kendinle ilgili, yanında taşımamı istediğin şeyler.</p>
          </div>
          <button className="icon-button notes-close" aria-label="Notları kapat" onClick={() => setNotesOpen(false)} data-testid="button-close-notes"><X size={18} /></button>
        </div>

        <div className="privacy-card" data-testid="text-notes-privacy">
          <div className="privacy-card-top"><span className="privacy-lock"><BookOpen size={15} /></span><span>Yalnızca sana ait</span><span className="lock-dot" /></div>
          <p>Notların bu tarayıcıda saklanır. Sohbetlerinde kullanılmasını sen seçersin.</p>
          <button className={`context-toggle ${store.notesInContext ? 'toggle-on' : ''}`} role="switch" aria-checked={store.notesInContext} onClick={() => setStore((current) => ({ ...current, notesInContext: !current.notesInContext }))} data-testid="toggle-notes-context">
            <span className="toggle-knob" />
            <span>{store.notesInContext ? 'Sohbetlerde kullanılıyor' : 'Sohbetlerde kullanılmıyor'}</span>
          </button>
        </div>

        <div className="notes-list-header">
          <div><span className="notes-list-title">NOT DEFTERİN</span><span className="notes-list-number">{String(store.notes.length).padStart(2, '0')}</span></div>
          <span className="private-label">ÖZEL</span>
        </div>
        <div className="notes-list" data-testid="notes-list">
          {store.notes.length ? store.notes.map((note, index) => (
            <article className="note-card fade-in" key={`${index}-${note.slice(0, 10)}`} data-testid={`note-card-${index}`}>
              <div className="note-card-meta"><span className="note-number">{String(index + 1).padStart(2, '0')}</span><span className="note-pin" /><div className="note-actions">
                {editingNote === index
                  ? <button aria-label="Düzenlemeyi iptal et" onClick={() => setEditingNote(null)} data-testid={`button-cancel-note-${index}`}><X size={14} /></button>
                  : <button aria-label="Notu düzenle" onClick={() => { setEditingNote(index); setEditingValue(note); }} data-testid={`button-edit-note-${index}`}><span>Düzenle</span></button>}
                <button aria-label="Notu sil" onClick={() => setDeleteTarget({ kind: 'note', index })} data-testid={`button-delete-note-${index}`}><Trash2 size={14} /></button>
              </div></div>
              {editingNote === index ? (
                <div className="note-edit-form">
                  <textarea value={editingValue} maxLength={2000} onChange={(event) => setEditingValue(event.target.value)} aria-label="Notu düzenle" data-testid={`input-edit-note-${index}`} />
                  <button onClick={() => saveEditedNote(index)} data-testid={`button-save-note-${index}`}><Check size={13} /> Kaydet</button>
                </div>
              ) : <p className="note-content" data-testid={`text-note-${index}`}>{note}</p>}
            </article>
          )) : (
            <div className="notes-empty" data-testid="empty-notes">
              <div className="notes-empty-icon"><BookOpen size={18} /></div>
              <strong>Sayfa henüz boş.</strong>
              <p>Kendine dair küçük bir not bile, zamanla güzel bir hafızaya dönüşür.</p>
              <span>ÖRNEK</span>
              <blockquote>“Önemli kararlar almadan önce biraz düşünmeye ihtiyaç duyarım.”</blockquote>
            </div>
          )}
        </div>

        <form className="add-note-form" onSubmit={addNote} data-testid="form-add-note">
          <label htmlFor="note-draft">Yeni bir not ekle</label>
          <textarea
            id="note-draft"
            value={noteDraft}
            onChange={(event) => setNoteDraft(event.target.value)}
            placeholder="Kendinle ilgili hatırlamamı istediğin…"
            rows={3}
            maxLength={2000}
            data-testid="input-new-note"
          />
          <div className="add-note-bottom"><span>{noteDraft.length} / 2000</span><button type="submit" disabled={!noteDraft.trim() || store.notes.length >= 50} data-testid="button-add-note"><Plus size={14} /> Notu ekle</button></div>
        </form>
        <div className="notes-panel-footer"><Sparkles size={11} className="footer-star" /><span>Unutulmaması gerekenler, yalnızca senin için.</span></div>
      </aside>

      {notesOpen && <button className="notes-scrim" aria-label="Notlar panelini kapat" onClick={() => setNotesOpen(false)} data-testid="button-dismiss-notes" />}
      {deleteTarget && (
        <div className="confirm-scrim" role="presentation">
          <section className="confirm-dialog fade-in" role="dialog" aria-modal="true" aria-labelledby="confirm-title" data-testid="dialog-confirm-delete">
            <div className="confirm-icon"><Trash2 size={17} /></div>
            <div className="confirm-eyebrow">BU İŞLEMİ GERİ ALAMAZSIN</div>
            <h2 id="confirm-title">{deleteTarget.kind === 'chat' ? 'Bu sohbet silinsin mi?' : 'Bu not silinsin mi?'}</h2>
            <p>{deleteTarget.kind === 'chat' ? 'Sohbet ve içindeki tüm mesajlar bu cihazdan kaldırılır.' : 'Bu not kişisel hafızandan kaldırılır.'}</p>
            <div className="confirm-actions">
              <button className="confirm-cancel" onClick={() => setDeleteTarget(null)} data-testid="button-cancel-delete">Vazgeç</button>
              <button className="confirm-delete" onClick={() => {
                if (deleteTarget.kind === 'chat') deleteChat(deleteTarget.id);
                else deleteNote(deleteTarget.index);
                setDeleteTarget(null);
              }} data-testid="button-confirm-delete">Evet, sil</button>
            </div>
          </section>
        </div>
      )}
      <div className="mobile-bottom-label"><span className="mobile-status-dot" /> Kişisel alanın</div>
    </main>
  );
}
