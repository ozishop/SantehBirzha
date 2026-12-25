import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Ban,
  Bell,
  BellOff,
  BellRing,
  Check,
  Copy,
  Eye,
  MessageSquare,
  Pencil,
  Pin,
  PinOff,
  Reply,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Smile,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useChat } from '../context/ChatContext';
import {
  CHAT_BAN_PRESETS,
  CHAT_MESSAGE_MAX_LENGTH,
  CHAT_QUICK_EMOJIS,
  canActorDeleteChatMessage,
  canActorEditChatMessage,
  canActorPinChatMessage,
  canViewerSendInChatThread,
  countMessageViewsByMasters,
  formatChatBanRemaining,
  formatMasterPresenceLabel,
  getActiveChatBanForMaster,
  insertEmojiAtCursor,
  isChatMessageAuthor,
  isMasterOnline,
} from '../utils/chatLogic';
import type { ChatMessage, ChatThread } from '../types/domain';

interface ChatWorkspaceProps {
  mode: 'master' | 'admin';
  externalGeneralDraft?: { text: string; key: number } | null;
  onExternalDraftApplied?: () => void;
}

export const ChatWorkspace: React.FC<ChatWorkspaceProps> = ({
  mode,
  externalGeneralDraft,
  onExternalDraftApplied,
}) => {
  const { activeMaster, masters } = useApp();
  const {
    isLoading,
    error,
    wsConnected,
    threads,
    messages,
    bans,
    personalNotices,
    masterReadCursors,
    onlineMasterIds,
    masterLastSeen,
    activeThreadId,
    setActiveThreadId,
    activeMasterBan,
    pushSupported,
    pushPermission,
    pushEnabled,
    isIosNonStandalone,
    togglePushNotifications,
    sendTestPush,
    sendMessage,
    editMessage,
    deleteMessage,
    pinMessage,
    banMasterInChat,
    liftChatBan,
    sendPersonalNotice,
    markNoticeRead,
  } = useChat();

  const [mobileShowList, setMobileShowList] = useState(false);
  const [threadSearch, setThreadSearch] = useState('');
  const [composerText, setComposerText] = useState('');
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [replyToMsg, setReplyToMsg] = useState<ChatMessage | null>(null);
  const [sending, setSending] = useState(false);

  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyMessageId, setBusyMessageId] = useState<string | null>(null);

  const [showBansPanel, setShowBansPanel] = useState(false);
  const [banTargetMasterId, setBanTargetMasterId] = useState<string | null>(null);
  const [banReason, setBanReason] = useState('Нарушение правил общения в общем чате');
  const [banMinutes, setBanMinutes] = useState<number>(60);
  const [banBusy, setBanBusy] = useState(false);

  const [showNoticePanel, setShowNoticePanel] = useState(false);
  const [noticeTargetMode, setNoticeTargetMode] = useState<'single' | 'all'>('single');
  const [noticeTargetMasterId, setNoticeTargetMasterId] = useState<string>('');
  const [noticeTitle, setNoticeTitle] = useState('');
  const [noticeBody, setNoticeBody] = useState('');
  const [noticeBusy, setNoticeBusy] = useState(false);

  const [pinnedCycleIdx, setPinnedCycleIdx] = useState(0);
  const [testPushBusy, setTestPushBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [activeActionMsg, setActiveActionMsg] = useState<ChatMessage | null>(null);
  const [messageReactions, setMessageReactions] = useState<Record<string, Record<string, number>>>({});

  const handleAddReaction = (messageId: string, emoji: string) => {
    setMessageReactions((prev) => {
      const msgMap = prev[messageId] || {};
      const currentCount = msgMap[emoji] || 0;
      return {
        ...prev,
        [messageId]: {
          ...msgMap,
          [emoji]: currentCount + 1,
        },
      };
    });
    setFeedback({ type: 'ok', text: `Реакция ${emoji} добавлена к сообщению!` });
    setActiveActionMsg(null);
  };

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const feedEndRef = useRef<HTMLDivElement | null>(null);
  const messageRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const actor = useMemo(
    () =>
      mode === 'admin'
        ? ({ role: 'admin' } as const)
        : ({ role: 'master', masterId: activeMaster?.id } as const),
    [mode, activeMaster?.id]
  );

  const activeThread: ChatThread | undefined = useMemo(
    () => threads.find((t) => t.id === activeThreadId) ?? threads[0],
    [threads, activeThreadId]
  );

  const appliedDraftKeyRef = useRef<number | null>(null);

  useEffect(() => {
    if (!activeThreadId && threads[0]?.id) {
      setActiveThreadId(threads[0].id);
    }
  }, [activeThreadId, threads, setActiveThreadId]);

  useEffect(() => {
    if (!externalGeneralDraft || appliedDraftKeyRef.current === externalGeneralDraft.key) return;
    const generalThread = threads.find((t) => t.type === 'general');
    if (!generalThread) return;
    appliedDraftKeyRef.current = externalGeneralDraft.key;
    if (activeThreadId !== generalThread.id) {
      setActiveThreadId(generalThread.id);
    }
    setMobileShowList(false);
    setReplyToMsg(null);
    setEditingMsgId(null);
    setComposerText(externalGeneralDraft.text);
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });
    onExternalDraftApplied?.();
  }, [externalGeneralDraft, threads, activeThreadId, setActiveThreadId, onExternalDraftApplied]);

  const filteredThreads = useMemo(() => {
    const q = threadSearch.trim().toLowerCase();
    if (!q) return threads;
    return threads.filter((t) => {
      if (t.type === 'general') return 'общий чат мастеров'.includes(q);
      return (
        t.title.toLowerCase().includes(q) ||
        (t.masterName || '').toLowerCase().includes(q) ||
        (t.masterCity || '').toLowerCase().includes(q)
      );
    });
  }, [threads, threadSearch]);

  const threadMessages = useMemo(() => {
    if (!activeThread) return [];
    return messages.filter((m) => m.threadId === activeThread.id);
  }, [messages, activeThread]);

  const pinnedMessages = useMemo(
    () => threadMessages.filter((m) => m.isPinned && !m.deletedAt),
    [threadMessages]
  );

  useEffect(() => {
    setPinnedCycleIdx(0);
  }, [activeThread?.id, pinnedMessages.length]);

  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [activeThread?.id, threadMessages.length]);

  const activeBans = useMemo(() => {
    const now = Date.now();
    return bans.filter((b) => !b.liftedAt && Date.parse(b.expiresAt) > now);
  }, [bans]);

  const validMasterIds = useMemo(
    () => (masters.length > 0 ? new Set(masters.map((m) => m.id)) : undefined),
    [masters]
  );

  const onlineMastersCount = useMemo(() => {
    if (masters.length === 0) return onlineMasterIds.length;
    return masters.filter((m) => onlineMasterIds.includes(m.id)).length;
  }, [masters, onlineMasterIds]);

  const sendPermission = useMemo(() => {
    if (!activeThread) return { allowed: false, reason: 'Выберите чат' };
    return canViewerSendInChatThread(actor, activeThread, bans);
  }, [actor, activeThread, bans]);

  const visiblePersonalNotices = useMemo(() => {
    if (mode === 'admin') {
      return personalNotices.slice(0, 10);
    }
    return personalNotices.filter((n) => n.targetMasterId === activeMaster?.id);
  }, [mode, personalNotices, activeMaster?.id]);

  const unreadMasterNotices = useMemo(
    () => (mode === 'master' ? visiblePersonalNotices.filter((n) => !n.isRead) : []),
    [mode, visiblePersonalNotices]
  );

  const handleSelectThread = (threadId: string) => {
    setActiveThreadId(threadId);
    setMobileShowList(false);
    setReplyToMsg(null);
    setEditingMsgId(null);
    setConfirmDeleteId(null);
  };

  const handleInsertEmoji = (emoji: string) => {
    const el = textareaRef.current;
    const start = el?.selectionStart ?? composerText.length;
    const end = el?.selectionEnd ?? composerText.length;
    const { nextText, nextCursor } = insertEmojiAtCursor(composerText, emoji, start, end);
    setComposerText(nextText);
    requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.focus();
        textareaRef.current.setSelectionRange(nextCursor, nextCursor);
      }
    });
  };

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!activeThread || sending) return;
    setFeedback(null);
    setSending(true);
    try {
      const res = await sendMessage({
        threadId: activeThread.id,
        body: composerText,
        replyToMessageId: replyToMsg?.id,
      });
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.error || 'Не удалось отправить сообщение' });
        return;
      }
      setComposerText('');
      setReplyToMsg(null);
      setShowEmojiPicker(false);
    } finally {
      setSending(false);
    }
  };

  const handleSaveEdit = async (messageId: string) => {
    if (savingEdit) return;
    setSavingEdit(true);
    setFeedback(null);
    try {
      const res = await editMessage({ messageId, body: editingText });
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.error || 'Не удалось сохранить изменения' });
        return;
      }
      setEditingMsgId(null);
      setEditingText('');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDelete = async (messageId: string) => {
    setBusyMessageId(messageId);
    setFeedback(null);
    try {
      const res = await deleteMessage(messageId);
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.error || 'Не удалось удалить сообщение' });
        return;
      }
      setConfirmDeleteId(null);
    } finally {
      setBusyMessageId(null);
    }
  };

  const handlePinToggle = async (msg: ChatMessage) => {
    setBusyMessageId(msg.id);
    setFeedback(null);
    try {
      const res = await pinMessage({ messageId: msg.id, pinned: !msg.isPinned });
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.error || 'Не удалось изменить закреп' });
      }
    } finally {
      setBusyMessageId(null);
    }
  };

  const handleOpenBanForm = (targetMasterId: string) => {
    setBanTargetMasterId(targetMasterId);
    setBanReason('Нарушение правил общения в общем чате');
    setBanMinutes(60);
    setShowNoticePanel(false);
    setShowBansPanel(false);
  };

  const handleSubmitBan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!banTargetMasterId || banBusy) return;
    setBanBusy(true);
    setFeedback(null);
    try {
      const res = await banMasterInChat({
        masterId: banTargetMasterId,
        reason: banReason,
        durationMinutes: banMinutes,
      });
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.error || 'Не удалось заблокировать пользователя' });
        return;
      }
      const targetName =
        masters.find((m) => m.id === banTargetMasterId)?.fullName || 'Мастер';
      setFeedback({
        type: 'ok',
        text: `${targetName} временно ограничен в общем чате и получил уведомление.`,
      });
      setBanTargetMasterId(null);
    } finally {
      setBanBusy(false);
    }
  };

  const handleLiftBan = async (banId: string) => {
    setFeedback(null);
    const res = await liftChatBan(banId);
    if (!res.ok) {
      setFeedback({ type: 'err', text: res.error || 'Не удалось снять блокировку' });
      return;
    }
    setFeedback({ type: 'ok', text: 'Блокировка в общем чате снята.' });
  };

  const handleOpenNoticeForm = (defaultMasterId?: string) => {
    setShowNoticePanel(true);
    setShowBanPanelHelper();
    if (defaultMasterId) {
      setNoticeTargetMode('single');
      setNoticeTargetMasterId(defaultMasterId);
    } else if (!noticeTargetMasterId && masters[0]?.id) {
      setNoticeTargetMasterId(masters[0].id);
    }
  };

  const setShowBanPanelHelper = () => {
    setBanTargetMasterId(null);
    setShowBansPanel(false);
  };

  const handleSubmitNotice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (noticeBusy) return;
    setNoticeBusy(true);
    setFeedback(null);
    try {
      const res = await sendPersonalNotice({
        masterId: noticeTargetMode === 'single' ? noticeTargetMasterId : undefined,
        broadcastAll: noticeTargetMode === 'all',
        title: noticeTitle,
        message: noticeBody,
      });
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.error || 'Не удалось отправить уведомление' });
        return;
      }
      setNoticeTitle('');
      setNoticeBody('');
      setShowNoticePanel(false);
      setFeedback({
        type: 'ok',
        text:
          noticeTargetMode === 'all'
            ? `Личное уведомление отправлено всем мастерам (${res.count ?? 0}).`
            : 'Личное уведомление отправлено мастеру.',
      });
    } finally {
      setNoticeBusy(false);
    }
  };

  const handleTogglePush = async () => {
    const res = await togglePushNotifications();
    if (res.message) {
      setFeedback({ type: res.ok ? 'ok' : 'err', text: res.message });
    }
  };

  const handleSendTestPush = async () => {
    if (testPushBusy) return;
    setTestPushBusy(true);
    setFeedback(null);
    try {
      const res = await sendTestPush(5);
      if (res.ok) {
        setFeedback({
          type: 'ok',
          text: `Тест-уведомление запущено на сервере! Заблокируйте экран телефона — уведомление со звуком придёт через ${res.scheduledInSeconds ?? 5} сек.`,
        });
      } else {
        setFeedback({
          type: 'err',
          text: res.error || 'Не удалось запланировать тестовый push.',
        });
      }
    } finally {
      setTestPushBusy(false);
    }
  };

  const activePinned =
    pinnedMessages.length > 0
      ? pinnedMessages[pinnedCycleIdx % pinnedMessages.length]
      : null;

  const activeDirectBan =
    mode === 'admin' && activeThread?.type === 'direct_admin' && activeThread.masterId
      ? getActiveChatBanForMaster(bans, activeThread.masterId)
      : null;

  const scrollToMessage = (messageId: string) => {
    const el = messageRefs.current[messageId];
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  const formatTime = (iso: string) =>
    new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });

  const formatDateTime = (iso: string) =>
    new Date(iso).toLocaleString('ru-RU', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });

  return (
    <div className="space-y-4">
      {/* Unread Personal Admin Notifications for Master */}
      {mode === 'master' && unreadMasterNotices.length > 0 && (
        <div className="rounded-2xl bg-sky-50/90 dark:bg-sky-950/35 border border-sky-200 dark:border-sky-800 p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs sm:text-sm font-extrabold text-sky-900 dark:text-sky-200">
              <Bell className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Личные уведомления от администратора ({unreadMasterNotices.length})</span>
            </div>
          </div>
          <div className="divide-y divide-sky-200/70 dark:divide-sky-800/70">
            {unreadMasterNotices.map((n) => (
              <div
                key={n.id}
                className="py-2 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
              >
                <div className="space-y-0.5 min-w-0">
                  <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                    {n.title}{' '}
                    <span className="font-normal text-slate-500 dark:text-slate-400 tabular-nums">
                      · {formatDateTime(n.createdAt)}
                    </span>
                  </div>
                  <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                    {n.message}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void markNoticeRead(n.id)}
                  className="min-h-[38px] px-3 rounded-lg bg-white dark:bg-slate-900 border border-sky-300 dark:border-sky-700 text-xs font-bold text-sky-800 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-900/50 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>Прочитано</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Feedback Banner */}
      {feedback && (
        <div
          role={feedback.type === 'err' ? 'alert' : 'status'}
          className={`rounded-2xl border px-4 py-3 text-xs sm:text-sm font-semibold flex items-center justify-between gap-2 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/35 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/35 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Скрыть сообщение"
            className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/35 px-4 py-3 text-xs sm:text-sm font-semibold text-rose-900 dark:text-rose-200"
        >
          {error}
        </div>
      )}

      {isIosNonStandalone && (
        <div
          role="note"
          className="rounded-2xl border border-amber-200 dark:border-amber-800 bg-amber-50/90 dark:bg-amber-950/35 px-4 py-3 text-xs text-amber-950 dark:text-amber-200 flex items-start gap-2.5"
        >
          <Bell className="w-4 h-4 shrink-0 mt-0.5 text-amber-700 dark:text-amber-300" aria-hidden="true" />
          <div className="space-y-0.5 leading-relaxed">
            <div className="font-extrabold">
              Для работы push-уведомлений на заблокированном iPhone (iOS 16.4+)
            </div>
            <p>
              Нажмите в Safari кнопку <strong>«Поделиться»</strong> → <strong>«На экран „Домой“»</strong> и откройте «СантехБиржу» с рабочего стола. В обычной вкладке Safari Apple блокирует фоновые push-уведомления.
            </p>
          </div>
        </div>
      )}

      {pushSupported && !pushEnabled && !isIosNonStandalone && (
        <div
          role="status"
          className={`rounded-2xl border px-4 py-3 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            pushPermission === 'denied'
              ? 'border-rose-200 dark:border-rose-800 bg-rose-50/90 dark:bg-rose-950/35 text-rose-950 dark:text-rose-200'
              : 'border-sky-200 dark:border-sky-800 bg-sky-50/90 dark:bg-sky-950/35 text-sky-950 dark:text-sky-200'
          }`}
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <BellRing
              className={`w-4 h-4 shrink-0 mt-0.5 ${
                pushPermission === 'denied'
                  ? 'text-rose-700 dark:text-rose-300'
                  : 'text-sky-700 dark:text-sky-300'
              }`}
              aria-hidden="true"
            />
            <div className="space-y-0.5 leading-relaxed">
              <div className="font-extrabold">
                {pushPermission === 'denied'
                  ? 'Уведомления заблокированы в настройках браузера'
                  : 'Push-уведомления, звук и значок на иконке не включены на этом устройстве'}
              </div>
              <p className="opacity-90">
                {pushPermission === 'denied'
                  ? 'Откройте настройки сайта в браузере (значок замка рядом с адресом) и разрешите «Уведомления», затем нажмите «Повторить».'
                  : 'Включите Push на этом телефоне или ПК, чтобы сообщения общего чата и связи с администратором приходили со звуком даже при заблокированном экране.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleTogglePush()}
            className={`min-h-[40px] px-4 rounded-xl text-xs font-extrabold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              pushPermission === 'denied'
                ? 'bg-rose-700 hover:bg-rose-800 text-white'
                : 'bg-sky-700 hover:bg-sky-800 text-white'
            }`}
          >
            {pushPermission === 'denied' ? 'Повторить подключение' : 'Включить Push и звук'}
          </button>
        </div>
      )}

      {/* Main Responsive Chat Shell */}
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden grid grid-cols-1 lg:grid-cols-[310px_1fr]">
        {/* Left Sidebar: Threads & Personal Notices */}
        <aside
          aria-label="Список чатов"
          className={`border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 flex flex-col bg-slate-50/70 dark:bg-slate-950/40 ${
            mobileShowList ? 'flex' : 'hidden lg:flex'
          }`}
        >
          <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-extrabold text-slate-900 dark:text-slate-100">
                {mode === 'admin' ? 'Чаты с мастерами' : 'Каналы связи'}
              </h2>
              {mode === 'admin' && (
                <button
                  type="button"
                  onClick={() =>
                    handleOpenNoticeForm(
                      activeThread?.type === 'direct_admin' ? activeThread.masterId : undefined
                    )
                  }
                  className="min-h-[36px] px-2.5 rounded-lg bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 text-white text-xs font-bold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                >
                  <Bell className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>Уведомить</span>
                </button>
              )}
            </div>

            {mode === 'admin' && (
              <div className="relative">
                <Search
                  className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={threadSearch}
                  onChange={(e) => setThreadSearch(e.target.value)}
                  placeholder="Поиск мастера..."
                  aria-label="Поиск мастера в чатах"
                  className="w-full min-h-[38px] pl-8 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>
            )}
          </div>

          <div className="divide-y divide-slate-200/70 dark:divide-slate-800/70 max-h-[520px] overflow-y-auto">
            {isLoading && threads.length === 0 ? (
              <div className="p-4 text-xs text-slate-500 dark:text-slate-400">
                Загрузка чатов...
              </div>
            ) : filteredThreads.length === 0 ? (
              <div className="p-4 text-xs text-slate-500 dark:text-slate-400">
                Чаты не найдены.
              </div>
            ) : (
              filteredThreads.map((t) => {
                const isSelected = activeThread?.id === t.id;
                const threadBan =
                  t.type === 'direct_admin' && t.masterId
                    ? getActiveChatBanForMaster(bans, t.masterId)
                    : null;
                const threadMasterOnline =
                  mode === 'admin' && t.type === 'direct_admin' && t.masterId
                    ? isMasterOnline(t.masterId, onlineMasterIds)
                    : false;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => handleSelectThread(t.id)}
                    aria-current={isSelected ? 'true' : undefined}
                    className={`w-full text-left px-3.5 py-3 flex items-start gap-2.5 transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-sky-50 dark:bg-sky-950/50'
                        : 'hover:bg-white dark:hover:bg-slate-900/60'
                    }`}
                  >
                    <div
                      className={`relative w-9 h-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                        t.type === 'general'
                          ? 'bg-sky-700 text-white'
                          : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {t.type === 'general' ? (
                        <Users className="w-4 h-4" aria-hidden="true" />
                      ) : mode === 'admin' ? (
                        <MessageSquare className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                      )}
                      {mode === 'admin' && t.type === 'direct_admin' && t.masterId && (
                        <span
                          aria-label={threadMasterOnline ? 'Мастер в сети' : 'Мастер не в сети'}
                          className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-white dark:border-slate-900 ${
                            threadMasterOnline ? 'bg-emerald-500' : 'bg-slate-400 dark:bg-slate-600'
                          }`}
                        />
                      )}
                    </div>

                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                          {t.title}
                        </span>
                        {t.unreadCount > 0 && (
                          <span className="font-mono-num text-xs font-extrabold text-sky-700 dark:text-sky-400 shrink-0">
                            +{t.unreadCount}
                          </span>
                        )}
                      </div>

                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate flex items-center gap-1.5">
                        {t.type === 'general' ? (
                          mode === 'admin' ? (
                            <span className="truncate">
                              <span className={onlineMastersCount > 0 ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : ''}>
                                В сети: {onlineMastersCount} из {masters.length}
                              </span>
                              {' · '}Блокировок: {activeBans.length}
                            </span>
                          ) : (
                            <span>Общий канал мастеров</span>
                          )
                        ) : mode === 'admin' ? (
                          <span className="truncate">
                            <span
                              className={`font-semibold ${
                                threadMasterOnline
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {threadMasterOnline ? 'В сети' : 'Не в сети'}
                            </span>
                            {' · '}г. {t.masterCity || 'Москва'}
                            {threadBan
                              ? ` · Бан ещё ${formatChatBanRemaining(threadBan.expiresAt)}`
                              : ''}
                          </span>
                        ) : (
                          <span>Личный канал с администратором</span>
                        )}
                      </div>

                      {t.lastMessagePreview && (
                        <div className="text-xs text-slate-600 dark:text-slate-300 truncate">
                          {t.lastMessagePreview}
                        </div>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Personal Notices Log inside Sidebar */}
          {visiblePersonalNotices.length > 0 && (
            <div className="mt-auto border-t border-slate-200 dark:border-slate-800 p-3.5 space-y-2">
              <div className="text-xs font-extrabold text-slate-700 dark:text-slate-300">
                {mode === 'admin'
                  ? `Отправленные уведомления (${visiblePersonalNotices.length})`
                  : `История личных уведомлений (${visiblePersonalNotices.length})`}
              </div>
              <div className="space-y-1.5 max-h-40 overflow-y-auto">
                {visiblePersonalNotices.slice(0, 5).map((n) => {
                  const targetName = n.targetMasterId
                    ? masters.find((m) => m.id === n.targetMasterId)?.fullName
                    : undefined;
                  return (
                    <div
                      key={n.id}
                      className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-2.5 py-2 text-[11px] space-y-0.5"
                    >
                      <div className="font-bold text-slate-800 dark:text-slate-200 truncate">
                        {n.title}
                      </div>
                      <div className="text-slate-500 dark:text-slate-400 truncate">
                        {mode === 'admin' && targetName ? `${targetName} · ` : ''}
                        {n.isRead ? 'Прочитано' : 'Новое'} · {formatDateTime(n.createdAt)}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </aside>

        {/* Right Pane: Active Thread */}
        <section
          aria-label="Окно переписки"
          className={`flex flex-col min-h-[540px] ${
            mobileShowList ? 'hidden lg:flex' : 'flex'
          }`}
        >
          {/* Thread Header */}
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2.5 bg-white dark:bg-slate-900">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => setMobileShowList(true)}
                aria-label="Вернуться к списку чатов"
                className="lg:hidden min-h-[44px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Чаты</span>
              </button>
              <div className="min-w-0">
                <h2 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-slate-100 truncate">
                  {activeThread?.title || 'Чат'}
                </h2>
                <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                  <span>
                    {activeThread?.type === 'general'
                      ? 'Общий чат с модерацией администратора'
                      : mode === 'admin' && activeThread?.masterCity
                      ? `Личный чат с мастером · г. ${activeThread.masterCity}`
                      : 'Приватный канал связи с администратором'}
                  </span>
                  <span aria-hidden="true">·</span>
                  {mode === 'admin' ? (
                    activeThread?.type === 'direct_admin' && activeThread.masterId ? (
                      (() => {
                        const masterOnline = isMasterOnline(activeThread.masterId, onlineMasterIds);
                        const label = formatMasterPresenceLabel(
                          masterOnline,
                          masterLastSeen[activeThread.masterId]
                        );
                        return (
                          <span
                            data-testid="admin-thread-master-presence"
                            className={`inline-flex items-center gap-1.5 font-semibold ${
                              masterOnline
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            <span
                              aria-hidden="true"
                              className={`w-2 h-2 rounded-full ${
                                masterOnline ? 'bg-emerald-500' : 'bg-slate-400 dark:bg-slate-600'
                              }`}
                            />
                            <span>{label}</span>
                          </span>
                        );
                      })()
                    ) : (
                      <span
                        data-testid="admin-general-online-count"
                        className={`inline-flex items-center gap-1.5 font-semibold ${
                          onlineMastersCount > 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className={`w-2 h-2 rounded-full ${
                            onlineMastersCount > 0
                              ? 'bg-emerald-500'
                              : 'bg-slate-400 dark:bg-slate-600'
                          }`}
                        />
                        <span>В сети мастеров: {onlineMastersCount} из {masters.length}</span>
                      </span>
                    )
                  ) : (
                    <span className={wsConnected ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : ''}>
                      {wsConnected ? 'В сети' : 'Синхронизация'}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {pushSupported && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleTogglePush()}
                    aria-pressed={pushEnabled}
                    aria-label={
                      pushEnabled
                        ? 'Отключить push-уведомления о сообщениях'
                        : 'Включить push-уведомления о сообщениях'
                    }
                    className={`min-h-[40px] px-3 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                      pushEnabled
                        ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                        : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
                    }`}
                  >
                    {pushEnabled ? (
                      <BellRing className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    ) : (
                      <BellOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    )}
                    <span>
                      {pushEnabled
                        ? 'Пуш: ВКЛ'
                        : pushPermission === 'denied'
                        ? 'Пуш заблокирован'
                        : 'Пуш: ВЫКЛ'}
                    </span>
                  </button>

                  {pushEnabled && (
                    <button
                      type="button"
                      disabled={testPushBusy}
                      onClick={() => void handleSendTestPush()}
                      className="min-h-[40px] px-3 rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/40 text-sky-800 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-900/50 text-xs font-bold whitespace-nowrap cursor-pointer disabled:opacity-60"
                    >
                      {testPushBusy ? 'Отправка...' : 'Тест пуш (5 сек)'}
                    </button>
                  )}
                </div>
              )}

              {mode === 'admin' && activeThread?.type === 'general' && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowBansPanel((v) => !v);
                      setShowNoticePanel(false);
                      setBanTargetMasterId(null);
                    }}
                    aria-expanded={showBansPanel}
                    className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <ShieldAlert className="w-3.5 h-3.5 text-rose-600 shrink-0" aria-hidden="true" />
                    <span>Блокировки ({activeBans.length})</span>
                  </button>

                  <select
                    onChange={(e) => {
                      const mId = e.target.value;
                      if (mId) {
                        handleOpenBanForm(mId);
                        e.target.value = '';
                      }
                    }}
                    defaultValue=""
                    aria-label="Заблокировать мастера из списка"
                    className="min-h-[40px] px-3 rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/40 text-xs font-bold text-rose-700 dark:text-rose-300 cursor-pointer"
                  >
                    <option value="" disabled>🚫 Заблокировать мастера...</option>
                    {masters.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.fullName} ({m.city})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {mode === 'admin' && activeThread?.type === 'direct_admin' && activeThread.masterId && (
                <>
                  <button
                    type="button"
                    onClick={() => handleOpenNoticeForm(activeThread.masterId)}
                    className="min-h-[40px] px-3 rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/40 text-xs font-bold text-sky-800 dark:text-sky-300 hover:bg-sky-100 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Bell className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>Личное уведомление</span>
                  </button>
                  {activeDirectBan ? (
                    <button
                      type="button"
                      onClick={() => void handleLiftBan(activeDirectBan.id)}
                      className="min-h-[40px] px-3 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-xs font-bold text-emerald-800 dark:text-emerald-300 whitespace-nowrap cursor-pointer"
                    >
                      Снять бан в чате
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleOpenBanForm(activeThread.masterId!)}
                      className="min-h-[40px] px-3 rounded-xl border border-rose-200 dark:border-rose-800 text-xs font-bold text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                    >
                      <Ban className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>Бан в общем чате</span>
                    </button>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Admin Inline Panel: Active Bans List */}
          {mode === 'admin' && showBansPanel && (
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-rose-50/50 dark:bg-rose-950/20 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold text-slate-900 dark:text-slate-100">
                  Временные блокировки в общем чате ({activeBans.length})
                </span>
                <button
                  type="button"
                  onClick={() => setShowBansPanel(false)}
                  aria-label="Закрыть список блокировок"
                  className="p-1 rounded-lg hover:bg-black/5 cursor-pointer"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
              {activeBans.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Активных блокировок в общем чате сейчас нет.
                </p>
              ) : (
                <div className="space-y-2">
                  {activeBans.map((b) => (
                    <div
                      key={b.id}
                      className="rounded-xl bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-900/60 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="space-y-0.5">
                        <div className="font-bold text-slate-900 dark:text-slate-100">
                          {b.masterName || 'Мастер'}{' '}
                          <span className="font-normal text-rose-700 dark:text-rose-400 tabular-nums">
                            · Осталось {formatChatBanRemaining(b.expiresAt)}
                          </span>
                        </div>
                        <div className="text-slate-600 dark:text-slate-300">
                          Причина: {b.reason}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleLiftBan(b.id)}
                        className="min-h-[36px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold whitespace-nowrap cursor-pointer"
                      >
                        Снять блокировку
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Admin Inline Panel: Temporary Ban Form */}
          {mode === 'admin' && banTargetMasterId && (
            <form
              onSubmit={(e) => void handleSubmitBan(e)}
              className="px-4 py-3 border-b border-rose-200 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/30 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold text-rose-900 dark:text-rose-200">
                  Временная блокировка в общем чате:{' '}
                  {masters.find((m) => m.id === banTargetMasterId)?.fullName || 'Мастер'}
                </span>
                <button
                  type="button"
                  onClick={() => setBanTargetMasterId(null)}
                  aria-label="Отменить блокировку"
                  className="p-1 rounded-lg hover:bg-black/5 cursor-pointer"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {CHAT_BAN_PRESETS.map((preset) => (
                  <button
                    key={preset.minutes}
                    type="button"
                    onClick={() => setBanMinutes(preset.minutes)}
                    className={`min-h-[34px] px-2.5 rounded-lg text-xs font-bold border cursor-pointer ${
                      banMinutes === preset.minutes
                        ? 'bg-rose-600 border-rose-600 text-white'
                        : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={banReason}
                  onChange={(e) => setBanReason(e.target.value)}
                  placeholder="Причина временной блокировки"
                  aria-label="Причина блокировки"
                  className="flex-1 min-h-[40px] px-3 rounded-lg border border-rose-200 dark:border-rose-800 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
                />
                <button
                  type="submit"
                  disabled={banBusy}
                  className="min-h-[40px] px-4 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-bold whitespace-nowrap cursor-pointer"
                >
                  {banBusy ? 'Сохранение...' : 'Заблокировать'}
                </button>
              </div>
            </form>
          )}

          {/* Admin Inline Panel: Send Personal Notification */}
          {mode === 'admin' && showNoticePanel && (
            <form
              onSubmit={(e) => void handleSubmitNotice(e)}
              className="px-4 py-3 border-b border-sky-200 dark:border-sky-900/60 bg-sky-50/70 dark:bg-sky-950/30 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold text-sky-900 dark:text-sky-200">
                  Отправка личного уведомления от администратора
                </span>
                <button
                  type="button"
                  onClick={() => setShowNoticePanel(false)}
                  aria-label="Закрыть форму уведомления"
                  className="p-1 rounded-lg hover:bg-black/5 cursor-pointer"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div className="flex items-center gap-1 p-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                  <button
                    type="button"
                    onClick={() => setNoticeTargetMode('single')}
                    className={`flex-1 min-h-[34px] rounded-md text-xs font-bold cursor-pointer ${
                      noticeTargetMode === 'single'
                        ? 'bg-sky-700 text-white'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Одному мастеру
                  </button>
                  <button
                    type="button"
                    onClick={() => setNoticeTargetMode('all')}
                    className={`flex-1 min-h-[34px] rounded-md text-xs font-bold cursor-pointer ${
                      noticeTargetMode === 'all'
                        ? 'bg-sky-700 text-white'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    Всем мастерам
                  </button>
                </div>

                {noticeTargetMode === 'single' && (
                  <select
                    aria-label="Получатель уведомления"
                    value={noticeTargetMasterId}
                    onChange={(e) => setNoticeTargetMasterId(e.target.value)}
                    className="min-h-[42px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
                  >
                    {masters.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.fullName} (г. {m.city || 'Москва'})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <input
                type="text"
                value={noticeTitle}
                onChange={(e) => setNoticeTitle(e.target.value)}
                placeholder="Заголовок уведомления (например: Срочный сбор или Пополнение баланса)"
                aria-label="Заголовок личного уведомления"
                className="w-full min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
              />
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={noticeBody}
                  onChange={(e) => setNoticeBody(e.target.value)}
                  placeholder="Текст личного уведомления..."
                  aria-label="Текст личного уведомления"
                  className="flex-1 min-h-[40px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100"
                />
                <button
                  type="submit"
                  disabled={noticeBusy}
                  className="min-h-[40px] px-4 rounded-lg bg-sky-700 hover:bg-sky-800 disabled:opacity-50 text-white text-xs font-bold whitespace-nowrap cursor-pointer"
                >
                  {noticeBusy ? 'Отправка...' : 'Отправить уведомление'}
                </button>
              </div>
            </form>
          )}

          {/* Pinned Message Banner */}
          {activePinned && (
            <div className="px-4 py-2.5 border-b border-amber-200 dark:border-amber-900/60 bg-amber-50/90 dark:bg-amber-950/30 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  scrollToMessage(activePinned.id);
                  if (pinnedMessages.length > 1) {
                    setPinnedCycleIdx((i) => (i + 1) % pinnedMessages.length);
                  }
                }}
                className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
              >
                <Pin className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0" aria-hidden="true" />
                <div className="min-w-0">
                  <div className="text-[11px] font-bold text-amber-900 dark:text-amber-300">
                    Закреплено{pinnedMessages.length > 1 ? ` (${(pinnedCycleIdx % pinnedMessages.length) + 1} из ${pinnedMessages.length})` : ''} · {activePinned.senderName}
                  </div>
                  <div className="text-xs text-slate-700 dark:text-slate-200 truncate">
                    {activePinned.body}
                  </div>
                </div>
              </button>
              {mode === 'admin' && (
                <button
                  type="button"
                  onClick={() => void handlePinToggle(activePinned)}
                  aria-label="Открепить сообщение"
                  className="min-h-[34px] px-2.5 rounded-lg border border-amber-300 dark:border-amber-800 text-[11px] font-bold text-amber-900 dark:text-amber-300 hover:bg-amber-100/70 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Открепить
                </button>
              )}
            </div>
          )}

          {/* Master General-Chat Ban Notice Banner */}
          {mode === 'master' && activeThread?.type === 'general' && activeMasterBan && (
            <div
              role="alert"
              className="px-4 py-3 border-b border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/35 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
            >
              <div className="text-xs text-rose-900 dark:text-rose-200 space-y-0.5">
                <div className="font-extrabold">
                  Отправка сообщений в общем чате ограничена ещё на{' '}
                  {formatChatBanRemaining(activeMasterBan.expiresAt)}
                </div>
                <div>
                  Причина: {activeMasterBan.reason}. Связь с администратором в личном чате доступна.
                </div>
              </div>
              {threads.find((t) => t.type === 'direct_admin') && (
                <button
                  type="button"
                  onClick={() => {
                    const direct = threads.find((t) => t.type === 'direct_admin');
                    if (direct) handleSelectThread(direct.id);
                  }}
                  className="min-h-[38px] px-3 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Написать администратору
                </button>
              )}
            </div>
          )}

          {/* Messages Stream */}
          <div className="flex-1 p-4 space-y-3 overflow-y-auto max-h-[460px] min-h-[280px] bg-slate-50/60 dark:bg-slate-950/30">
            {threadMessages.length === 0 ? (
              <div className="h-full min-h-[220px] flex flex-col items-center justify-center text-center text-xs text-slate-500 dark:text-slate-400 space-y-1.5">
                <MessageSquare className="w-6 h-6 opacity-40" aria-hidden="true" />
                <p className="font-semibold text-slate-600 dark:text-slate-300">
                  Сообщений пока нет.
                </p>
                <p>Напишите первое сообщение ниже — оно придёт участникам в реальном времени.</p>
              </div>
            ) : (
              threadMessages.map((msg) => {
                const isOwn = isChatMessageAuthor(actor, msg);
                const isDeleted = Boolean(msg.deletedAt);
                const replyParent = msg.replyToMessageId
                  ? threadMessages.find((m) => m.id === msg.replyToMessageId && !m.deletedAt)
                  : undefined;
                const canEdit = activeThread
                  ? canActorEditChatMessage(actor, msg, activeThread, bans).allowed
                  : false;
                const canDelete = canActorDeleteChatMessage(actor, msg);
                const canPin = canActorPinChatMessage(actor, msg);
                const isEditing = editingMsgId === msg.id;
                const isConfirmingDel = confirmDeleteId === msg.id;
                const isBusy = busyMessageId === msg.id;

                return (
                  <div
                    key={msg.id}
                    ref={(el) => {
                      messageRefs.current[msg.id] = el;
                    }}
                    className={`flex flex-col ${isOwn ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      onClick={() => setActiveActionMsg(msg)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        setActiveActionMsg(msg);
                      }}
                      title="Нажмите для действий с сообщением"
                      className={`max-w-[92%] sm:max-w-[78%] rounded-2xl px-3.5 py-2.5 border space-y-1.5 cursor-pointer transition-all hover:shadow-sm ${
                        isDeleted
                          ? 'bg-slate-100/80 dark:bg-slate-900/50 border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400'
                          : isOwn
                          ? 'bg-sky-700 border-sky-700 text-white'
                          : msg.senderRole === 'admin'
                          ? 'bg-amber-50/70 dark:bg-amber-950/25 border-amber-200 dark:border-amber-900/60 text-slate-900 dark:text-slate-100'
                          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100'
                      }`}
                    >
                      {/* Header metadata */}
                      <div
                        className={`text-[11px] flex flex-wrap items-center gap-x-1.5 ${
                          isOwn && !isDeleted
                            ? 'text-sky-100'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        <span
                          className={`font-bold ${
                            isOwn && !isDeleted
                              ? 'text-white'
                              : msg.senderRole === 'admin'
                              ? 'text-amber-800 dark:text-amber-300'
                              : 'text-slate-800 dark:text-slate-200'
                          }`}
                        >
                          {msg.senderName}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{formatTime(msg.createdAt)}</span>
                        {msg.editedAt && !isDeleted && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>(изменено)</span>
                          </>
                        )}
                        {msg.isPinned && !isDeleted && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-semibold inline-flex items-center gap-0.5">
                              <Pin className="w-3 h-3" aria-hidden="true" />
                              Закреплено
                            </span>
                          </>
                        )}
                      </div>

                      {/* Reply quote */}
                      {replyParent && !isDeleted && (
                        <div
                          className={`w-full text-left rounded-xl px-2.5 py-1.5 text-[11px] border ${
                            isOwn
                              ? 'bg-sky-800/60 border-sky-500/50 text-sky-100'
                              : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          <div className="font-bold truncate">{replyParent.senderName}</div>
                          <div className="truncate opacity-90">{replyParent.body}</div>
                        </div>
                      )}

                      {/* Message body or inline edit */}
                      {isDeleted ? (
                        <p className="text-xs italic">
                          {msg.deletedByRole === 'admin'
                            ? 'Сообщение удалено администратором'
                            : 'Сообщение удалено автором'}
                        </p>
                      ) : isEditing ? (
                        <div className="space-y-2 pt-0.5" onClick={(e) => e.stopPropagation()}>
                          <textarea
                            rows={2}
                            value={editingText}
                            onChange={(e) => setEditingText(e.target.value)}
                            aria-label="Текст редактируемого сообщения"
                            className="w-full min-w-[220px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 px-3 py-2 text-xs sm:text-sm"
                          />
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              disabled={savingEdit}
                              onClick={() => void handleSaveEdit(msg.id)}
                              className="min-h-[34px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                            >
                              {savingEdit ? 'Сохранение...' : 'Сохранить'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingMsgId(null);
                                setEditingText('');
                              }}
                              className="min-h-[34px] px-2.5 rounded-lg bg-slate-200 dark:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-semibold cursor-pointer"
                            >
                              Отмена
                            </button>
                          </div>
                        </div>
                      ) : (
                        <p className="text-xs sm:text-sm whitespace-pre-wrap break-words leading-relaxed">
                          {msg.body}
                        </p>
                      )}

                      {/* Reaction pills & Admin message views */}
                      {(() => {
                        const combinedReactions = {
                          ...(msg.reactions || {}),
                          ...(messageReactions[msg.id] || {}),
                        };
                        const hasReactions = Object.keys(combinedReactions).length > 0;
                        const viewInfo =
                          mode === 'admin' && !isDeleted
                            ? countMessageViewsByMasters(msg, masterReadCursors, validMasterIds)
                            : null;
                        if (!hasReactions && !viewInfo) return null;
                        return (
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                            <div className="flex flex-wrap items-center gap-1">
                              {Object.entries(combinedReactions).map(([emoji, count]) => (
                                <span
                                  key={emoji}
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border ${
                                    isOwn
                                      ? 'bg-sky-800/80 border-sky-500/60 text-white'
                                      : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200'
                                  }`}
                                >
                                  <span>{emoji}</span>
                                  <span className="tabular-nums">{count}</span>
                                </span>
                              ))}
                            </div>
                            {viewInfo && (
                              <span
                                data-testid={`msg-views-${msg.id}`}
                                aria-label={`Просмотрели мастеров: ${viewInfo.viewCount}`}
                                title={
                                  viewInfo.viewCount > 0
                                    ? `Просмотрели мастеров: ${viewInfo.viewCount}`
                                    : 'Пока никто из мастеров не просмотрел'
                                }
                                className={`ml-auto inline-flex items-center gap-1 text-[11px] font-semibold tabular-nums ${
                                  isOwn
                                    ? 'text-sky-100/90'
                                    : 'text-slate-400 dark:text-slate-500'
                                }`}
                              >
                                <Eye className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                <span>{viewInfo.viewCount}</span>
                              </span>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  </div>
                );
              })
            )}
            <div ref={feedEndRef} />
          </div>

          {/* Composer or Restriction Notice */}
          {sendPermission.allowed ? (
            <form
              onSubmit={(e) => void handleSend(e)}
              className="p-3 sm:p-4 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2.5 relative"
            >
              {replyToMsg && (
                <div className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-3 py-2 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <span className="font-bold text-slate-800 dark:text-slate-200">
                      Ответ для {replyToMsg.senderName}:{' '}
                    </span>
                    <span className="text-slate-500 dark:text-slate-400 truncate">
                      {replyToMsg.body}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setReplyToMsg(null)}
                    aria-label="Отменить ответ"
                    className="p-1 rounded hover:bg-black/5 cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              )}

              {showEmojiPicker && (
                <div
                  role="dialog"
                  aria-label="Выбор смайликов"
                  className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-lg p-3 grid grid-cols-6 sm:grid-cols-9 gap-1.5"
                >
                  {CHAT_QUICK_EMOJIS.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      onClick={() => handleInsertEmoji(emoji)}
                      aria-label={`Вставить смайлик ${emoji}`}
                      className="min-h-[40px] rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-lg flex items-center justify-center cursor-pointer transition-colors"
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              )}

              <div className="flex items-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowEmojiPicker((v) => !v)}
                  aria-label="Открыть панель смайликов"
                  aria-expanded={showEmojiPicker}
                  className={`min-h-[44px] min-w-[44px] rounded-xl border flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                    showEmojiPicker
                      ? 'border-sky-500 bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300'
                      : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                  }`}
                >
                  <Smile className="w-5 h-5" aria-hidden="true" />
                </button>

                <textarea
                  ref={textareaRef}
                  rows={1}
                  maxLength={CHAT_MESSAGE_MAX_LENGTH}
                  disabled={sending}
                  value={composerText}
                  onChange={(e) => setComposerText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void handleSend();
                    }
                  }}
                  placeholder="Напишите сообщение..."
                  aria-label="Текст сообщения в чат"
                  className="flex-1 min-h-[44px] max-h-32 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 resize-y disabled:opacity-60"
                />

                <button
                  type="submit"
                  disabled={sending || !composerText.trim()}
                  aria-label="Отправить сообщение"
                  className="min-h-[44px] px-4 rounded-xl bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 disabled:opacity-50 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                >
                  <Send className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span className="hidden sm:inline">{sending ? 'Отправка...' : 'Отправить'}</span>
                </button>
              </div>
            </form>
          ) : (
            <div className="p-3 sm:p-4 border-t border-rose-200 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/30 text-xs text-rose-800 dark:text-rose-300 text-center font-medium">
              {activeThread?.type === 'general' && mode === 'master'
                ? 'Отправка сообщений в общем чате временно ограничена администратором.'
                : 'Отправка сообщений в этот чат недоступна.'}
            </div>
          )}
        </section>
      </div>

      {/* Message Action Popup Modal */}
      {activeActionMsg && (
        <div
          role="dialog"
          aria-label="Действия с сообщением"
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 animate-fadeIn"
          onClick={() => setActiveActionMsg(null)}
        >
          <div
            className="w-full max-w-sm rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
              <div className="min-w-0">
                <div className="text-xs font-bold text-slate-800 dark:text-slate-200 truncate">
                  {activeActionMsg.senderName}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                  {activeActionMsg.body}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveActionMsg(null)}
                aria-label="Закрыть"
                className="p-1.5 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            {/* Admin Message Viewers Summary */}
            {mode === 'admin' && !activeActionMsg.deletedAt && (() => {
              const info = countMessageViewsByMasters(
                activeActionMsg,
                masterReadCursors,
                validMasterIds
              );
              const viewerNames = info.viewerMasterIds
                .map((id) => masters.find((m) => m.id === id)?.fullName)
                .filter((name): name is string => Boolean(name));
              return (
                <div className="rounded-2xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 px-3.5 py-2.5 space-y-1">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-200">
                    <Eye className="w-3.5 h-3.5 text-sky-600 shrink-0" aria-hidden="true" />
                    <span>Просмотры мастеров: {info.viewCount}</span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    {viewerNames.length > 0
                      ? viewerNames.join(', ')
                      : info.viewCount > 0
                      ? `Просмотрели мастеров: ${info.viewCount}`
                      : 'Пока никто из мастеров не просмотрел это сообщение.'}
                  </p>
                </div>
              );
            })()}

            {/* Quick Reactions */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-extrabold text-slate-400 uppercase tracking-wider">
                Реакция
              </div>
              <div className="flex items-center justify-between gap-1.5">
                {['👍', '❤️', '🔥', '👏', '💡', '🚀', '⭐'].map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => handleAddReaction(activeActionMsg.id, emoji)}
                    className="min-h-[40px] flex-1 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-sky-100 dark:hover:bg-sky-900/40 text-lg flex items-center justify-center cursor-pointer transition-colors"
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            </div>

            {/* Actions List */}
            <div className="space-y-1 pt-1 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setReplyToMsg(activeActionMsg);
                  setActiveActionMsg(null);
                }}
                className="w-full min-h-[42px] px-3 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-2.5 cursor-pointer"
              >
                <Reply className="w-4 h-4 text-sky-600 shrink-0" aria-hidden="true" />
                <span>Ответить на сообщение</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(activeActionMsg.body);
                  setFeedback({ type: 'ok', text: 'Текст сообщения скопирован в буфер обмена.' });
                  setActiveActionMsg(null);
                }}
                className="w-full min-h-[42px] px-3 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-2.5 cursor-pointer"
              >
                <Copy className="w-4 h-4 text-sky-600 shrink-0" aria-hidden="true" />
                <span>Копировать текст</span>
              </button>

              {activeThread && canActorEditChatMessage(actor, activeActionMsg, activeThread, bans).allowed && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingMsgId(activeActionMsg.id);
                    setEditingText(activeActionMsg.body);
                    setConfirmDeleteId(null);
                    setActiveActionMsg(null);
                  }}
                  className="w-full min-h-[42px] px-3 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-2.5 cursor-pointer"
                >
                  <Pencil className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
                  <span>Изменить сообщение</span>
                </button>
              )}

              {canActorPinChatMessage(actor, activeActionMsg) && (
                <button
                  type="button"
                  onClick={() => {
                    void handlePinToggle(activeActionMsg);
                    setActiveActionMsg(null);
                  }}
                  className="w-full min-h-[42px] px-3 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-2.5 cursor-pointer"
                >
                  {activeActionMsg.isPinned ? (
                    <>
                      <PinOff className="w-4 h-4 text-amber-600 shrink-0" aria-hidden="true" />
                      <span>Открепить сообщение</span>
                    </>
                  ) : (
                    <>
                      <Pin className="w-4 h-4 text-amber-600 shrink-0" aria-hidden="true" />
                      <span>Закрепить сообщение</span>
                    </>
                  )}
                </button>
              )}

              {mode === 'admin' && activeActionMsg.senderRole === 'master' && activeActionMsg.senderMasterId && (
                <button
                  type="button"
                  onClick={() => {
                    handleOpenBanForm(activeActionMsg.senderMasterId!);
                    setActiveActionMsg(null);
                  }}
                  className="w-full min-h-[42px] px-3 rounded-xl hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs font-bold text-rose-700 dark:text-rose-300 flex items-center gap-2.5 cursor-pointer"
                >
                  <Ban className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Заблокировать мастера в чате</span>
                </button>
              )}

              {canActorDeleteChatMessage(actor, activeActionMsg) && (
                <button
                  type="button"
                  onClick={() => {
                    void handleDelete(activeActionMsg.id);
                    setActiveActionMsg(null);
                  }}
                  className="w-full min-h-[42px] px-3 rounded-xl hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs font-bold text-rose-700 dark:text-rose-300 flex items-center gap-2.5 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Удалить сообщение</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
