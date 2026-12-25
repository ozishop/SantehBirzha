import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canActorDeleteChatMessage,
  canActorEditChatMessage,
  canActorPinChatMessage,
  canViewerReadChatThread,
  canViewerSendInChatThread,
  countMessageViewsByMasters,
  countThreadUnreadMessages,
  detectNewChatAlertsFromBootstrap,
  formatChatBanRemaining,
  formatMasterPresenceLabel,
  getActiveChatBanForMaster,
  insertEmojiAtCursor,
  isMasterOnline,
  mergeChatMessageList,
  upsertMasterReadCursorList,
  validateChatBanInput,
  validateChatMessageBody,
  validatePersonalNoticeInput,
} from './chatLogic';
import type { ChatBan, ChatMasterReadCursor, ChatMessage, ChatThread } from '../types/domain';

const generalThread: ChatThread = {
  id: 'thread-general',
  type: 'general',
  title: 'Общий чат мастеров',
  unreadCount: 0,
  createdAt: '2026-12-14T00:00:00.000Z',
};

const directThreadMaster1: ChatThread = {
  id: 'thread-direct-1',
  type: 'direct_admin',
  masterId: 'master-1',
  masterName: 'Иван Петров',
  title: 'Связь с администратором',
  unreadCount: 0,
  createdAt: '2026-12-14T00:00:00.000Z',
};

const now = Date.parse('2026-12-14T10:00:00.000Z');

const activeBan: ChatBan = {
  id: 'ban-1',
  masterId: 'master-1',
  reason: 'Флуд в общем чате',
  bannedByName: 'Администратор',
  expiresAt: '2026-12-14T11:30:00.000Z',
  createdAt: '2026-12-14T09:30:00.000Z',
};

const liftedBan: ChatBan = {
  ...activeBan,
  id: 'ban-2',
  liftedAt: '2026-12-14T09:45:00.000Z',
};

test('validateChatMessageBody trims whitespace and enforces max length', () => {
  assert.equal(validateChatMessageBody('   ').ok, false);
  const valid = validateChatMessageBody('  Привет, коллеги! 🔧  ');
  assert.deepEqual(valid, { ok: true, body: 'Привет, коллеги! 🔧' });
  assert.equal(validateChatMessageBody('а'.repeat(2001)).ok, false);
});

test('validateChatBanInput and validatePersonalNoticeInput validate bounds cleanly', () => {
  assert.equal(validateChatBanInput('ок', 15).ok, false);
  assert.equal(validateChatBanInput('Нарушение правил', 0).ok, false);
  assert.deepEqual(validateChatBanInput(' Нарушение правил ', 60), {
    ok: true,
    reason: 'Нарушение правил',
    durationMinutes: 60,
  });

  assert.equal(validatePersonalNoticeInput('А', 'Текст').ok, false);
  assert.equal(validatePersonalNoticeInput('Заголовок', 'ок').ok, false);
  assert.deepEqual(validatePersonalNoticeInput(' Внимание ', ' Срочно проверьте чат '), {
    ok: true,
    title: 'Внимание',
    message: 'Срочно проверьте чат',
  });
});

test('getActiveChatBanForMaster ignores lifted/expired bans and formats remaining time', () => {
  assert.equal(getActiveChatBanForMaster([liftedBan], 'master-1', now), null);
  const found = getActiveChatBanForMaster([liftedBan, activeBan], 'master-1', now);
  assert.equal(found?.id, 'ban-1');
  assert.equal(formatChatBanRemaining(activeBan.expiresAt, now), '1 ч 30 мин.');
  assert.equal(formatChatBanRemaining('2026-12-14T09:00:00.000Z', now), 'истекла');
});

test('chat thread access isolates private admin chats to owner and admin', () => {
  assert.equal(canViewerReadChatThread({ role: 'master', masterId: 'master-1' }, generalThread), true);
  assert.equal(canViewerReadChatThread({ role: 'master', masterId: 'master-1' }, directThreadMaster1), true);
  assert.equal(canViewerReadChatThread({ role: 'master', masterId: 'master-2' }, directThreadMaster1), false);
  assert.equal(canViewerReadChatThread({ role: 'admin' }, directThreadMaster1), true);
});

test('temporary ban blocks master from sending in general chat but allows direct admin chat', () => {
  const genRes = canViewerSendInChatThread(
    { role: 'master', masterId: 'master-1' },
    generalThread,
    [activeBan],
    now
  );
  assert.equal(genRes.allowed, false);
  assert.ok(genRes.reason?.includes('1 ч 30 мин.'));

  const directRes = canViewerSendInChatThread(
    { role: 'master', masterId: 'master-1' },
    directThreadMaster1,
    [activeBan],
    now
  );
  assert.equal(directRes.allowed, true);

  const adminRes = canViewerSendInChatThread({ role: 'admin' }, generalThread, [activeBan], now);
  assert.equal(adminRes.allowed, true);
});

test('message moderation permissions allow author edit/delete and admin delete/pin', () => {
  const msg: ChatMessage = {
    id: 'msg-1',
    threadId: generalThread.id,
    senderRole: 'master',
    senderMasterId: 'master-1',
    senderName: 'Иван Петров',
    body: 'Текст',
    isPinned: false,
    createdAt: '2026-12-14T09:50:00.000Z',
  };

  assert.equal(canActorEditChatMessage({ role: 'master', masterId: 'master-1' }, msg, generalThread, [], now).allowed, true);
  assert.equal(canActorEditChatMessage({ role: 'master', masterId: 'master-1' }, msg, generalThread, [activeBan], now).allowed, false);
  assert.equal(canActorEditChatMessage({ role: 'master', masterId: 'master-2' }, msg, generalThread, [], now).allowed, false);
  assert.equal(canActorEditChatMessage({ role: 'admin' }, msg, generalThread, [], now).allowed, false);

  assert.equal(canActorDeleteChatMessage({ role: 'master', masterId: 'master-1' }, msg), true);
  assert.equal(canActorDeleteChatMessage({ role: 'master', masterId: 'master-2' }, msg), false);
  assert.equal(canActorDeleteChatMessage({ role: 'admin' }, msg), true);

  assert.equal(canActorPinChatMessage({ role: 'master', masterId: 'master-1' }, msg), false);
  assert.equal(canActorPinChatMessage({ role: 'admin' }, msg), true);

  const deletedMsg: ChatMessage = { ...msg, deletedAt: '2026-12-14T09:55:00.000Z', deletedByRole: 'admin' };
  assert.equal(canActorDeleteChatMessage({ role: 'admin' }, deletedMsg), false);
  assert.equal(canActorPinChatMessage({ role: 'admin' }, deletedMsg), false);
});

test('countThreadUnreadMessages, insertEmojiAtCursor, and mergeChatMessageList behave deterministically', () => {
  const msgs: ChatMessage[] = [
    {
      id: 'm1',
      threadId: generalThread.id,
      senderRole: 'admin',
      senderName: 'Админ',
      body: 'Важно',
      isPinned: false,
      createdAt: '2026-12-14T09:10:00.000Z',
    },
    {
      id: 'm2',
      threadId: generalThread.id,
      senderRole: 'master',
      senderMasterId: 'master-1',
      senderName: 'Я',
      body: 'Понял',
      isPinned: false,
      createdAt: '2026-12-14T09:20:00.000Z',
    },
    {
      id: 'm3',
      threadId: generalThread.id,
      senderRole: 'master',
      senderMasterId: 'master-2',
      senderName: 'Коллега',
      body: 'Поддержу',
      isPinned: false,
      createdAt: '2026-12-14T09:30:00.000Z',
    },
  ];

  // Cursor at 09:05: m1 and m3 are unread for master-1; m2 is own message so excluded
  assert.equal(
    countThreadUnreadMessages(msgs, '2026-12-14T09:05:00.000Z', { role: 'master', masterId: 'master-1' }),
    2
  );
  // Idempotent merge updates m2 without duplication
  const updatedM2: ChatMessage = { ...msgs[1], body: 'Понял и выезжаю', editedAt: '2026-12-14T09:21:00.000Z' };
  const merged = mergeChatMessageList(msgs, updatedM2);
  assert.equal(merged.length, 3);
  assert.equal(merged[1].body, 'Понял и выезжаю');

  const inserted = insertEmojiAtCursor('Привет мир', '🔧', 6, 6);
  assert.equal(inserted.nextText, 'Привет🔧 мир');
  assert.equal(inserted.nextCursor, 6 + '🔧'.length);
});

test('detectNewChatAlertsFromBootstrap ignores known/own/visible messages and prioritizes unread incoming alerts', () => {
  const baselineMsg: ChatMessage = {
    id: 'msg-old',
    threadId: generalThread.id,
    senderRole: 'master',
    senderMasterId: 'master-2',
    senderName: 'Коллега',
    body: 'Старое сообщение',
    isPinned: false,
    createdAt: '2026-12-14T09:00:00.000Z',
  };

  const quiet = detectNewChatAlertsFromBootstrap({
    actor: { role: 'master', masterId: 'master-1' },
    threads: [generalThread, directThreadMaster1],
    messages: [baselineMsg],
    personalNotices: [],
    knownMessageIds: new Set(['msg-old']),
    knownNoticeIds: new Set<string>(),
    activeThreadId: null,
    isChatVisible: false,
  });
  assert.equal(quiet.newMessages.length, 0);
  assert.equal(quiet.newNotices.length, 0);
  assert.equal(quiet.latestAlert, null);

  const detected = detectNewChatAlertsFromBootstrap({
    actor: { role: 'master', masterId: 'master-1' },
    threads: [generalThread, directThreadMaster1],
    messages: [
      baselineMsg,
      {
        id: 'msg-own',
        threadId: generalThread.id,
        senderRole: 'master',
        senderMasterId: 'master-1',
        senderName: 'Я',
        body: 'Моё сообщение',
        isPinned: false,
        createdAt: '2026-12-14T09:01:00.000Z',
      },
      {
        id: 'msg-new-admin',
        threadId: directThreadMaster1.id,
        senderRole: 'admin',
        senderName: 'Администратор',
        body: 'Проверьте личку',
        isPinned: false,
        createdAt: '2026-12-14T09:02:00.000Z',
      },
    ],
    personalNotices: [
      {
        id: 'notice-1',
        targetMasterId: 'master-1',
        title: 'Важное уведомление',
        message: 'Подтвердите график',
        isRead: false,
        createdAt: '2026-12-14T09:03:00.000Z',
      },
    ],
    knownMessageIds: new Set(['msg-old']),
    knownNoticeIds: new Set<string>(),
    activeThreadId: generalThread.id,
    isChatVisible: true,
  });

  assert.equal(detected.newMessages.length, 1);
  assert.equal(detected.newMessages[0].id, 'msg-new-admin');
  assert.equal(detected.newNotices.length, 1);
  assert.equal(detected.newNotices[0].id, 'notice-1');
  assert.equal(detected.latestAlert?.id, 'notice-1');
  assert.equal(detected.latestAlert?.kind, 'notice');

  const msgOnly = detectNewChatAlertsFromBootstrap({
    actor: { role: 'master', masterId: 'master-1' },
    threads: [generalThread, directThreadMaster1],
    messages: [
      baselineMsg,
      {
        id: 'msg-new-admin',
        threadId: directThreadMaster1.id,
        senderRole: 'admin',
        senderName: 'Администратор',
        body: 'Проверьте личку',
        isPinned: false,
        createdAt: '2026-12-14T09:02:00.000Z',
      },
    ],
    personalNotices: [],
    knownMessageIds: new Set(['msg-old']),
    knownNoticeIds: new Set<string>(),
    activeThreadId: generalThread.id,
    isChatVisible: false,
  });
  assert.equal(msgOnly.latestAlert?.id, 'msg-new-admin');
  assert.equal(msgOnly.latestAlert?.kind, 'message');
  assert.equal(msgOnly.latestAlert?.threadId, directThreadMaster1.id);
});

test('countMessageViewsByMasters counts unique masters with cursor >= createdAt and excludes author/deleted', () => {
  const adminMsg: ChatMessage = {
    id: 'm-admin',
    threadId: generalThread.id,
    senderRole: 'admin',
    senderName: 'Администратор',
    body: 'Доброе утро, коллеги',
    isPinned: false,
    createdAt: '2026-12-14T09:00:00.000Z',
  };
  const master1Msg: ChatMessage = {
    id: 'm-master1',
    threadId: generalThread.id,
    senderRole: 'master',
    senderMasterId: 'master-1',
    senderName: 'Иван Петров',
    body: 'Выезжаю на заказ',
    isPinned: false,
    createdAt: '2026-12-14T09:10:00.000Z',
  };
  const deletedMsg: ChatMessage = {
    ...adminMsg,
    id: 'm-deleted',
    deletedAt: '2026-12-14T09:20:00.000Z',
    deletedByRole: 'admin',
  };

  let cursors: ChatMasterReadCursor[] = [
    { masterId: 'master-1', threadId: generalThread.id, lastReadAt: '2026-12-14T09:10:00.000Z' },
    { masterId: 'master-2', threadId: generalThread.id, lastReadAt: '2026-12-14T09:05:00.000Z' },
    { masterId: 'master-3', threadId: directThreadMaster1.id, lastReadAt: '2026-12-14T09:30:00.000Z' },
  ];

  // Admin message read by master-1 and master-2 (master-3 is on a different thread)
  const adminViews = countMessageViewsByMasters(adminMsg, cursors);
  assert.equal(adminViews.viewCount, 2);
  assert.deepEqual(adminViews.viewerMasterIds.sort(), ['master-1', 'master-2']);

  // Master-1 message: master-1's own cursor excluded, master-2's cursor is 09:05 < 09:10 -> 0 views
  assert.equal(countMessageViewsByMasters(master1Msg, cursors).viewCount, 0);

  // Deleted message always has 0 views
  assert.equal(countMessageViewsByMasters(deletedMsg, cursors).viewCount, 0);

  // Upsert master-2 cursor forward -> master-1 message now has 1 view; older update ignored
  cursors = upsertMasterReadCursorList(cursors, {
    masterId: 'master-2',
    threadId: generalThread.id,
    lastReadAt: '2026-12-14T09:15:00.000Z',
  });
  cursors = upsertMasterReadCursorList(cursors, {
    masterId: 'master-2',
    threadId: generalThread.id,
    lastReadAt: '2026-12-14T08:00:00.000Z',
  });
  assert.equal(countMessageViewsByMasters(master1Msg, cursors).viewCount, 1);

  // Filtering by validMasterIds excludes unknown/non-master IDs
  const filtered = countMessageViewsByMasters(
    adminMsg,
    cursors,
    new Set(['master-1'])
  );
  assert.equal(filtered.viewCount, 1);
});

test('isMasterOnline and formatMasterPresenceLabel return clear online and offline labels', () => {
  assert.equal(isMasterOnline('master-1', ['master-1', 'master-2']), true);
  assert.equal(isMasterOnline('master-3', ['master-1', 'master-2']), false);
  assert.equal(isMasterOnline(undefined, ['master-1']), false);

  assert.equal(formatMasterPresenceLabel(true, undefined, now), 'В сети');
  assert.equal(
    formatMasterPresenceLabel(false, '2026-12-14T09:59:30.000Z', now),
    'Не в сети · только что'
  );
  assert.equal(
    formatMasterPresenceLabel(false, '2026-12-14T09:48:00.000Z', now),
    'Не в сети · 12 мин. назад'
  );
  assert.equal(
    formatMasterPresenceLabel(false, '2026-12-14T06:00:00.000Z', now),
    'Не в сети'
  );
  assert.equal(formatMasterPresenceLabel(false, undefined, now), 'Не в сети');
});

