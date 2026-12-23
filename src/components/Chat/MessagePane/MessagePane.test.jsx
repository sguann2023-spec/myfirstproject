import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Provider } from 'react-redux';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import appStore from '@renderer/store';
import { selectUniqueActiveQuestionByToolName, userQuestionsActions } from '@renderer/store/userQuestions';
import MessagePane from './MessagePane';

const reviewIpc = vi.hoisted(() => {
  const listeners = {};
  const listen = (type) => (callback) => {
    listeners[type] = callback;
    return () => delete listeners[type];
  };
  window.electronAPI = { cherryChatStream: { onQuestionRequest: listen('request'), onQuestionResult: listen('result') } };
  return listeners;
});

vi.mock('@renderer/store', async () => {
  const { configureStore } = await import('@reduxjs/toolkit');
  const { useSelector } = await import('react-redux');
  const { default: userQuestions } = await import('@renderer/store/userQuestions');
  return { default: configureStore({ reducer: { userQuestions } }), useAppSelector: useSelector };
});

const layout = vi.hoisted(() => ({
  height: 1200,
  viewport: 400,
  scrollTo: vi.fn(),
}));

vi.mock('@renderer/components/VirtualList', () => ({
  DynamicVirtualList: React.forwardRef(({ list, children, footer, shouldAdjustScrollPositionOnItemSizeChange }, ref) => {
    const elementRef = React.useRef(null);
    layout.shouldAdjustScrollPositionOnItemSizeChange = shouldAdjustScrollPositionOnItemSizeChange;
    React.useImperativeHandle(ref, () => {
      const element = elementRef.current;
      Object.defineProperties(element, {
        scrollHeight: { configurable: true, get: () => layout.height },
        clientHeight: { configurable: true, get: () => layout.viewport },
      });
      element.scrollTo = (options) => {
        layout.scrollTo(options);
        element.scrollTop = options.top;
        element.dispatchEvent(new Event('scroll'));
      };
      return {
        scrollElement: () => element,
        getTotalSize: () => layout.height - 24,
        measure: () => {},
        resizeItem: () => {},
      };
    });
    return <div ref={elementRef} data-testid="scroller">{list.map(children)}{footer}</div>;
  }),
}));

vi.mock('./MessageGroup/MessageGroup', () => ({
  default: ({ messages }) => (
    <div>
      {messages.map((message) => (
        `${message.content}${message.draftRequest ? '[draft]' : ''}${message.imageGenerateRequest ? '[image]' : ''}${message.imageAttachments?.length ? '[attachments]' : ''}${message.aborted ? '[aborted]' : ''}${message.blocks?.map((block) => block.content).join('') || ''}`
      )).join('')}
    </div>
  ),
}));
vi.mock('./WelcomePage', () => ({ default: () => <div>Welcome</div> }));

let container;
let root;
let frames;
let observers;
let messages;

const render = async (session = 'session-1', props = {}) => {
  await act(async () => root.render(
    <Provider store={appStore}><MessagePane messages={messages} runtimeSessionId={session} {...props} /></Provider>
  ));
};
const flushSingleFrame = async () => {
  const pending = [...frames.values()];
  frames.clear();
  await act(async () => pending.forEach((callback) => callback(0)));
};
const flushFrames = async () => {
  for (let i = 0; frames.size > 0 && i < 10; i += 1) {
    await flushSingleFrame();
  }
  expect(frames.size).toBe(0);
};
const scroller = () => container.querySelector('[data-testid="scroller"]');
const scroll = async (top) => {
  await act(async () => {
    scroller().scrollTop = top;
    scroller().dispatchEvent(new Event('scroll'));
  });
};
const wheelUp = async () => {
  await act(async () => scroller().dispatchEvent(new WheelEvent('wheel', { deltaY: -100 })));
};

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  appStore.dispatch(userQuestionsActions.clearAll());
  window.api = { agentTools: { answerQuestion: vi.fn() } };
  layout.height = 1200;
  layout.viewport = 400;
  layout.scrollTo.mockClear();
  layout.shouldAdjustScrollPositionOnItemSizeChange = undefined;
  messages = [{ id: '1', role: 'user', content: 'Hello' }];
  frames = new Map();
  observers = new Set();
  let id = 0;
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    frames.set(++id, callback);
    return id;
  });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((frame) => frames.delete(frame));
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback) {
      this.callback = callback;
    }
    observe(element) {
      this.element = element;
      observers.add(this);
    }
    disconnect() {
      observers.delete(this);
    }
  });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('updates the list when only user image attachments change', async () => {
  await render();
  expect(container.textContent).not.toContain('[attachments]');
  messages = [{ ...messages[0], imageAttachments: [{ name: 'one.png' }] }];
  await render();
  expect(container.textContent).toContain('[attachments]');
});

it.each([['draftRequest', '[draft]'], ['imageGenerateRequest', '[image]']])('restores %s without other message changes', async (key, marker) => {
  await render();
  expect(container.textContent).not.toContain(marker);
  messages = [{ ...messages[0], [key]: { name: 'restored' } }];
  await render();
  expect(container.textContent).toContain(marker);
});

function audioReview(sessionId, tracks) {
  return {
    requestId: `review-${sessionId}`, toolCallId: `${sessionId}:review`, toolName: 'video_audio_review',
    toolId: 'video_audio_review', inputPreview: '', createdAt: 1,
    presentation: { kind: 'video-audio-review', sessionId, tracks },
    input: { questions: [{
      id: 'confirm', type: 'single_select', header: '视频配音确认', question: '请试听并核对情绪和音乐。',
      options: [{ id: 'approve', label: '确认并生成视频' }, { id: 'revise', label: '先调整声音' }, { id: 'cancel', label: '取消生成' }]
    }] }
  };
}

const track = (label, source = '/tmp/voice #?%.wav') => ({ label, source, report: '情绪自然，背景音正常' });
const reviewCard = () => scroller()?.querySelector('.video-audio-review-card');
const radio = (value) => reviewCard().querySelector(`input[value="${value}"]`);
const click = (element) => act(async () => { element.click(); });
const emitReview = (payload) => act(async () => reviewIpc.request(payload));
const finishReview = (request, status) => act(async () => reviewIpc.result({
  requestId: request.requestId, toolCallId: request.toolCallId, status, updatedInput: {},
}));

describe('MessagePane inline video audio review', () => {
  it('renders one review after the messages with inline players and no modal', async () => {
    const request = audioReview('session-1', [track('对白'), track('混音', '/tmp/mix.wav')]);
    await render();
    await flushFrames();
    layout.scrollTo.mockClear();
    layout.height = 1470;
    await emitReview(request);
    await emitReview(request);
    await flushFrames();
    expect(layout.scrollTo).toHaveBeenLastCalledWith({ top: 1070, behavior: 'auto' });
    expect(scroller().querySelectorAll('.video-audio-review-card')).toHaveLength(1);
    expect(scroller().textContent.indexOf('Hello')).toBeLessThan(scroller().textContent.indexOf('视频配音确认'));
    expect(document.querySelector('[role="dialog"], .ant-modal-mask')).toBeNull();
    expect(reviewCard().querySelector('details')).toBeNull();
    expect(reviewCard().textContent).not.toContain('情绪自然');
    const players = reviewCard().querySelectorAll('audio');
    expect(players[0].getAttribute('src')).toBe('file:///tmp/voice%20%23%3F%25.wav');
    expect(players[0].controls).toBe(true);
    expect(radio('approve').disabled).toBe(false);
    await act(async () => players[0].dispatchEvent(new Event('ended')));
    expect(radio('approve').disabled).toBe(false);
    await act(async () => players[1].dispatchEvent(new Event('ended')));
    expect(radio('approve').disabled).toBe(false);
    await act(async () => players[1].dispatchEvent(new Event('error')));
    expect(radio('approve').disabled).toBe(false);
    expect(reviewCard().textContent).toContain('无法播放');
    expect(radio('revise').disabled).toBe(false);
  });

  it('keeps requests isolated, pauses on switch, and leaves ordinary questions separate', async () => {
    const a = audioReview('session-1', [track('配音 A')]);
    const b = audioReview('session-2', [track('配音 B')]);
    await emitReview(b);
    await render();
    expect(reviewCard()).toBeNull();
    await emitReview(a);
    expect(reviewCard().textContent).toContain('配音 A');
    expect(selectUniqueActiveQuestionByToolName(appStore.getState().userQuestions, 'AskUserQuestion')).toBeUndefined();
    const player = reviewCard().querySelector('audio');
    Object.defineProperty(player, 'paused', { value: false });
    player.pause = vi.fn();
    await render('session-2');
    expect(player.pause).toHaveBeenCalledOnce();
    expect(reviewCard().textContent).toContain('配音 B');
    await render();
    expect(reviewCard().textContent).toContain('配音 A');
    await finishReview(a, 'cancelled');
    expect(reviewCard()).toBeNull();
    expect(window.api.agentTools.answerQuestion).not.toHaveBeenCalled();
  });

  it.each(['approve', 'revise', 'cancel'])('submits %s in the card once and clears it on the matching result', async (decision) => {
    const request = audioReview('session-1', [track('对白')]);
    const answerQuestion = window.api.agentTools.answerQuestion.mockResolvedValue({ success: true });
    await render();
    await emitReview(request);
    if (decision === 'approve') {
      await act(async () => reviewCard().querySelector('audio').dispatchEvent(new Event('ended')));
    }
    await click(radio(decision));
    if (decision === 'revise') {
      const textarea = reviewCard().querySelector('textarea');
      const setValue = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
      await act(async () => {
        setValue.call(textarea, '  背景音乐再小一点  ');
        textarea.dispatchEvent(new Event('input', { bubbles: true }));
      });
    }
    const button = reviewCard().querySelector('button[type="submit"]');
    await act(async () => { button.click(); button.click(); });
    expect(answerQuestion).toHaveBeenCalledExactlyOnceWith({ requestId: request.requestId, updatedInput: {
      structuredAnswers: { confirm: { type: 'single_select', selectedIds: [decision], ...(decision === 'revise'
        ? { optionInputs: { revise: { type: 'text', text: '背景音乐再小一点' } } } : {})
      } }
    } });
    expect(button.disabled).toBe(true);
    await emitReview(request);
    expect(button.disabled).toBe(true);
    await finishReview(request, 'answered');
    expect(reviewCard()).toBeNull();
    expect(appStore.getState().userQuestions).toEqual({ requests: {}, resolvedInputs: {} });
  });

  it('allows retrying an answer after an IPC failure without reopening the card', async () => {
    const request = audioReview('session-1', [track('对白')]);
    const answerQuestion = window.api.agentTools.answerQuestion
      .mockResolvedValueOnce({ success: false })
      .mockResolvedValueOnce({ success: true });
    await render();
    await emitReview(request);
    const card = reviewCard();
    await click(radio('cancel'));
    const button = card.querySelector('button[type="submit"]');
    await click(button);
    expect(card.querySelector('[role="alert"]').textContent).toContain('请重试');
    expect(button.disabled).toBe(false);
    await click(button);
    expect(answerQuestion).toHaveBeenCalledTimes(2);
    expect(reviewCard()).toBe(card);
    await finishReview(request, 'answered');
    expect(reviewCard()).toBeNull();
  });

  it('does not pull the scroll position to a new review while reading earlier messages', async () => {
    await render();
    await flushFrames();
    await wheelUp();
    await scroll(100);
    layout.scrollTo.mockClear();
    await emitReview(audioReview('session-1', [track('对白')]));
    await flushFrames();
    expect(layout.scrollTo).not.toHaveBeenCalled();
    expect(scroller().scrollTop).toBe(100);
  });

  it('shows a pending review even while an empty session is loading', async () => {
    messages = [];
    await emitReview(audioReview('session-1', [track('对白')]));
    await render('session-1', { sending: true, historyLoading: true });
    expect(reviewCard().textContent).toContain('对白');
    expect(container.textContent).not.toContain('Welcome');
  });
});

describe('MessagePane empty state', () => {
  it('does not show the new-chat welcome page while an empty chat is running', async () => {
    messages = [];
    await render('session-1', { sending: true });
    expect(container.querySelector('[role="status"]')).not.toBeNull();
    expect(container.textContent).toContain('对话正在进行中');
    expect(container.textContent).not.toContain('Welcome');

    messages = [{ id: 'reply', role: 'assistant', content: 'Recovered reply' }];
    await render('session-1', { sending: true });
    expect(container.querySelector('[role="status"]')).toBeNull();
    expect(container.textContent).toContain('Recovered reply');
  });

  it('shows history loading before the running state and welcomes an idle empty chat', async () => {
    messages = [];
    await render('session-1', { sending: true, historyLoading: true });
    expect(container.textContent).toContain('正在加载对话记录');
    expect(container.textContent).not.toContain('Welcome');

    await render('session-1', { sending: false, historyLoading: false });
    expect(container.querySelector('[role="status"]')).toBeNull();
    expect(container.textContent).toContain('Welcome');
  });
});

describe('MessagePane auto-scroll', () => {
  it('renders terminal block and interrupted-state updates when message text is unchanged', async () => {
    messages = [{ id: 'reply', role: 'assistant', content: '', blocks: [] }];
    await render();
    expect(container.textContent).toBe('');

    messages = [{
      ...messages[0],
      aborted: true,
      blocks: [{ id: 'thought', content: 'Partial reasoning' }],
    }];
    await render();

    expect(container.textContent).toBe('[aborted]Partial reasoning');
  });

  it('opens existing history at the actual bottom, including padding', async () => {
    await render();
    await flushFrames();
    expect(layout.scrollTo).toHaveBeenLastCalledWith({ top: 800, behavior: 'auto' });
  });

  it('keeps following when a new message group increases the height', async () => {
    await render();
    await flushFrames();
    layout.scrollTo.mockClear();
    layout.height = 1600;
    messages = [...messages, { id: '2', role: 'assistant', content: 'Reply' }];
    await render();
    await flushFrames();
    expect(layout.scrollTo).toHaveBeenLastCalledWith({ top: 1200, behavior: 'auto' });
  });

  it('does not mistake a layout scroll event during streaming for opting out', async () => {
    await render();
    await flushFrames();
    layout.height = 1800;
    await scroll(800);
    messages = [{ ...messages[0], content: 'More streamed content' }];
    await render();
    await flushFrames();
    expect(scroller().scrollTop).toBe(1400);
  });

  it('does not mistake a resize-correction scroll for opting out while following', async () => {
    await render();
    await flushFrames();
    expect(scroller().scrollTop).toBe(800);

    const observer = [...observers].find((entry) => entry.element !== scroller());
    // The streamed group first grows (its measured size is reported), then a
    // placeholder inside it collapses.
    vi.spyOn(observer.element, 'getBoundingClientRect').mockReturnValue({ height: 700 });
    await act(async () => observer.callback());
    await flushFrames();
    expect(scroller().scrollTop).toBe(800);

    // The virtualizer corrects the offset synchronously for the shrink, and
    // its scroll event fires while the content height is still stale, so the
    // distance below looks larger than it really is.
    vi.spyOn(observer.element, 'getBoundingClientRect').mockReturnValue({ height: 600 });
    await act(async () => observer.callback());
    await act(async () => scroll(700));
    await flushFrames();
    expect(scroller().scrollTop).toBe(800);

    // Following must continue for the rest of the stream.
    layout.height = 1600;
    vi.spyOn(observer.element, 'getBoundingClientRect').mockReturnValue({ height: 1000 });
    await act(async () => observer.callback());
    await flushFrames();
    expect(scroller().scrollTop).toBe(1200);
  });

  it('suppresses virtualizer scroll corrections only while following', async () => {
    await render();
    await flushFrames();
    const shouldAdjust = layout.shouldAdjustScrollPositionOnItemSizeChange;
    expect(typeof shouldAdjust).toBe('function');

    const instance = { getScrollOffset: () => 800, scrollAdjustments: 0 };
    // Following the bottom: corrections would fight the follow-up scroll.
    expect(shouldAdjust({ start: 100 }, -100, instance)).toBe(false);

    // Reading above the bottom: keep the default above-viewport anchoring.
    await wheelUp();
    expect(shouldAdjust({ start: 100 }, -100, instance)).toBe(true);
    expect(shouldAdjust({ start: 900 }, -100, instance)).toBe(false);
  });

  it('cancels queued following on upward wheel input and resumes at the bottom', async () => {
    await render();
    await flushFrames();
    layout.scrollTo.mockClear();
    layout.height = 1600;
    messages = [...messages, { id: '2', role: 'assistant', content: 'Reply' }];
    await render();
    await wheelUp();
    await scroll(500);
    await flushFrames();
    expect(layout.scrollTo).not.toHaveBeenCalled();
    messages = [...messages, { id: '3', role: 'assistant', content: 'Next' }];
    await render();
    await flushFrames();
    expect(layout.scrollTo).not.toHaveBeenCalled();
    await scroll(1200);
    layout.height = 1800;
    messages = [...messages, { id: '4', role: 'assistant', content: 'Next reply' }];
    await render();
    await flushFrames();
    expect(scroller().scrollTop).toBe(1400);
  });

  it('pauses for upward scrollbar or keyboard scrolling', async () => {
    await render();
    await flushFrames();
    layout.scrollTo.mockClear();
    await scroll(500);
    messages = [{ ...messages[0], content: 'Updated' }];
    await render();
    await flushFrames();
    expect(layout.scrollTo).not.toHaveBeenCalled();
  });

  it.each([false, true])('resumes at the bottom on send, with assistant placeholder: %s', async (withPlaceholder) => {
    await render();
    await flushFrames();
    await wheelUp();
    await scroll(200);
    layout.height = 1600;
    messages = [...messages, { id: 'sent', role: 'user', content: 'New request' }];
    if (withPlaceholder) messages.push({ id: 'reply', role: 'assistant', content: '' });
    await render('session-1', { sending: true });
    await flushFrames();
    expect(scroller().scrollTop).toBe(1200);
    layout.height = 1800;
    const observer = [...observers].find((entry) => entry.element !== scroller());
    vi.spyOn(observer.element, 'getBoundingClientRect').mockReturnValue({ height: 1776 });
    await act(async () => observer.callback());
    await flushFrames();
    expect(scroller().scrollTop).toBe(1400);
  });

  it('follows viewport resizing only while follow mode is active', async () => {
    await render();
    await flushFrames();
    const observer = [...observers].find((entry) => entry.element === scroller());
    layout.viewport = 300;
    await act(async () => observer.callback());
    await flushFrames();
    expect(scroller().scrollTop).toBe(900);
    await wheelUp();
    layout.scrollTo.mockClear();
    layout.viewport = 200;
    await act(async () => observer.callback());
    await flushFrames();
    expect(layout.scrollTo).not.toHaveBeenCalled();
  });

  it('follows delayed message layout growth', async () => {
    await render();
    await flushFrames();
    layout.height = 1800;
    const observer = [...observers].find((entry) => entry.element !== scroller());
    vi.spyOn(observer.element, 'getBoundingClientRect').mockReturnValue({ height: 1776 });
    await act(async () => observer.callback());
    await flushFrames();
    expect(scroller().scrollTop).toBe(1400);
  });

  it('keeps following after completion removes the loading indicator', async () => {
    layout.height = 1499;
    layout.viewport = 330;
    await render('session-1', { sending: true });
    await flushFrames();
    expect(scroller().scrollTop).toBe(1169);
    layout.height = 1467;
    await scroll(1137);
    await render('session-1', { sending: false, historyLoading: true });
    const observer = [...observers].find((entry) => entry.element !== scroller());
    layout.height = 1500;
    vi.spyOn(observer.element, 'getBoundingClientRect').mockReturnValue({ height: 1476 });
    await act(async () => observer.callback());
    await flushFrames();
    expect(scroller().scrollTop).toBe(1170);
  });

  it('does not resume a user-paused view when completion shrinks the bottom', async () => {
    await render('session-1', { sending: true });
    await flushFrames();
    await wheelUp();
    layout.scrollTo.mockClear();
    layout.height = 1168;
    await scroll(768);
    await render('session-1', { sending: false });
    const observer = [...observers].find((entry) => entry.element !== scroller());
    vi.spyOn(observer.element, 'getBoundingClientRect').mockReturnValue({ height: 1144 });
    await act(async () => observer.callback());
    await flushFrames();
    expect(layout.scrollTo).not.toHaveBeenCalled();
  });

  it('restores following when switching sessions or leaving the empty page', async () => {
    await render();
    await flushFrames();
    await wheelUp();
    await render('session-2');
    await flushFrames();
    expect(scroller().scrollTop).toBe(800);
    messages = [];
    await render('session-2');
    messages = [{ id: 'new', role: 'assistant', content: 'New session' }];
    await render('session-2');
    await flushFrames();
    expect(scroller().scrollTop).toBe(800);
  });

  it('reaches the new session bottom after its virtual height settles', async () => {
    await render();
    await flushFrames();
    await wheelUp();
    await scroll(200);

    layout.height = 1600;
    messages = [{ id: 'new', role: 'assistant', content: 'A much longer restored session' }];
    await render('session-2');

    // The first frame uses the height available when the session changed.
    await flushSingleFrame();
    expect(scroller().scrollTop).toBe(1200);

    // Virtual-list measurement may settle after that first scroll.
    layout.height = 2200;
    const observer = [...observers].find((entry) => entry.element !== scroller());
    vi.spyOn(observer.element, 'getBoundingClientRect').mockReturnValue({ height: 2176 });
    await act(async () => observer.callback());
    await flushFrames();
    expect(scroller().scrollTop).toBe(1800);
  });

  it.each(['shared-runtime', null])('resets following by chat identity with runtime ID %s', async (runtimeSessionId) => {
    await render(runtimeSessionId, { chatSessionId: 'chat-1' });
    await flushFrames();
    await wheelUp();
    await scroll(200);
    layout.scrollTo.mockClear();

    await render(runtimeSessionId, { chatSessionId: 'chat-2' });
    await flushFrames();
    expect(scroller().scrollTop).toBe(800);
    expect(layout.scrollTo).toHaveBeenCalled();
  });

  it('preserves the second session scroll when message updates replace the first request', async () => {
    await render();
    await flushFrames();
    await wheelUp();
    await scroll(200);

    layout.height = 1600;
    messages = [{ id: 'new', role: 'assistant', content: 'Restored history' }];
    await render('session-2');
    await flushSingleFrame();
    expect(scroller().scrollTop).toBe(1200);

    // Total virtual height can change without a message ResizeObserver report.
    layout.height = 2200;
    await scroll(1000);
    await flushSingleFrame();
    expect(scroller().scrollTop).toBe(1800);
  });

  it('lets upward wheel input cancel the second session scroll', async () => {
    await render();
    await flushSingleFrame();
    layout.scrollTo.mockClear();
    await wheelUp();
    await scroll(200);
    layout.height = 2200;
    await flushFrames();
    expect(layout.scrollTo).not.toHaveBeenCalled();
    expect(scroller().scrollTop).toBe(200);
  });

  it('cancels pending animation frames when unmounted', async () => {
    await render();
    expect(frames.size).toBeGreaterThan(0);
    await act(async () => root.render(null));
    expect(frames.size).toBe(0);
  });
});
