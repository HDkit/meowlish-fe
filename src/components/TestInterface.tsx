'use client';

import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { Button } from './ui/button';
import { useParams, useRouter } from 'next/navigation';
import { ExamPracticeService } from '@/lib/api-client';
import { extractApiErrorMessage } from '@/lib/api-response';
import { useToast } from '@/components/ui/use-toast';
import { Clock, Send, Volume2, ChevronRight, ChevronLeft, Flag, MessageSquare, Save, X, CheckCircle2, Loader2, AlertTriangle } from 'lucide-react';
import { AnswerSync, registerAttemptSync, type AnswerKind, type SyncStatus } from '@/lib/answer-sync';
import { TextHighlighter } from './TextHighlighter';
import { translateToVietnamese } from '@/lib/translate';
import { DictionaryLauncherButton, DictionaryProvider } from './dictionary/DictionaryProvider';
import { type FileAsset, toSrcSet, variantsFor } from '@/lib/responsive-image';


// ─── Types ────────────────────────────────────────────────────────────────────

/** Mirrors ChoiceDataDto from API — no isCorrect exposed to test takers */
type ChoiceData = {
  key: string;
  content?: string;
};

/** Mirrors QuestionDataDto from API */
type QuestionData = {
  id: string;
  type: 'MCQ' | 'MCQ_MULTI' | 'Fill' | 'FillAny' | 'Writing';
  content: string;
  order: number;
  fileUrls: string[];
  /** fileUrls with the images' resized copies (same order); absent on older backends */
  files?: FileAsset[];
  choices: ChoiceData[];
  // UI-only fields populated during flatten
  sectionId: string;
  globalIndex: number; // 1-based across entire exam
};

/**
 * Mirrors SectionDataDto from API.
 * contentType drives rendering:
 *  - 'SECTION'        → has child sections, no direct questions
 *  - 'QUESTION'       → has direct questions (leaf section)
 *  - 'instructions'   → directive is a short banner, no questions
 *  - 'audio-script'   → directive hidden during exam, shown in review
 *  - 'group'          → short directive label above a question cluster
 *  (The API stores whatever string the admin entered in contentType / section.type)
 */
type SectionData = {
  id: string;
  name?: string;
  directive: string;
  type: string;   // contentType — 'SECTION' | 'QUESTION' | 'instructions' | 'audio-script' | 'group'
  order: number;
  fileUrls: string[];
  /** fileUrls with the images' resized copies (same order); absent on older backends */
  files?: FileAsset[];
  questions: QuestionData[];
  sections: SectionData[];
  // UI-only fields populated during flatten
  parentId?: string;
  depth: number;
};

/** Flat index used by components */
type FlatQuestion = QuestionData & {
  /** The deepest section that directly owns this question */
  ownerSection: SectionData;
  /** All ancestor sections from root down to ownerSection */
  ancestorSections: SectionData[];
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Walk the nested SectionDataDto tree and produce two flat arrays:
 *  - flatSections: every section with parentId + depth set
 *  - flatQuestions: every question with ownerSection + ancestor chain
 * Questions are ordered globally by section order then question order.
 */
function flattenAttemptData(
  rootSections: SectionData[],
  parentId?: string,
  ancestorChain: SectionData[] = [],
  depth = 0,
  globalCounter = { n: 0 },
): { flatSections: SectionData[]; flatQuestions: FlatQuestion[] } {
  const flatSections: SectionData[] = [];
  const flatQuestions: FlatQuestion[] = [];

  const sorted = [...rootSections].sort((a, b) => a.order - b.order);

  for (const sec of sorted) {
    // Annotate section
    sec.parentId = parentId;
    sec.depth = depth;
    flatSections.push(sec);

    const chain = [...ancestorChain, sec];

    // Direct questions in this section
    const sortedQ = [...(sec.questions || [])].sort((a, b) => a.order - b.order);
    for (const q of sortedQ) {
      globalCounter.n += 1;
      flatQuestions.push({
        ...q,
        sectionId: sec.id,
        globalIndex: globalCounter.n,
        ownerSection: sec,
        ancestorSections: chain,
      });
    }

    // Recurse into child sections
    if (sec.sections?.length) {
      const child = flattenAttemptData(sec.sections, sec.id, chain, depth + 1, globalCounter);
      flatSections.push(...child.flatSections);
      flatQuestions.push(...child.flatQuestions);
    }
  }

  return { flatSections, flatQuestions };
}

/**
 * Given a question, return all sections that should be visible in the passage panel.
 * Rules:
 *  - All ancestor sections with a non-empty directive are shown, EXCEPT audio-script.
 *  - Sections with contentType SECTION and no directive are skipped (they're just structural).
 */
function getPassageSections(q: FlatQuestion): SectionData[] {
  return q.ancestorSections.filter(
    (s) => s.type !== 'audio-script' && s.directive?.trim(),
  );
}

/** Images in the split layouts take 45% of the question panel's width. */
const SPLIT_IMAGE_SIZES = '(max-width: 768px) 100vw, 45vw';

function formatMediaUrl(url: string): string {
  if (!url) return '';
  if (url.startsWith('http://') || url.startsWith('https://')) return url;
  return `https://${url}`;
}

/**
 * Return the audio URL (if any) attached to any ancestor section of the given question.
 * IELTS convention: audio lives on the Part-level section, not per-question.
 */
function getSectionAudioUrl(q: FlatQuestion): string | null {
  for (const s of q.ancestorSections) {
    const url = s.fileUrls?.find(
      (u) => u.match(/\.(mp3|wav|ogg|m4a)(\?.*)?$/i),
    );
    if (url) return formatMediaUrl(url);
  }
  return null;
}

function isImageUrl(url: string): boolean {
  return !!url.match(/\.(jpe?g|png|gif|webp|svg)(\?.*)?$/i);
}

/**
 * Format seconds → mm:ss or h:mm:ss
 */
function formatTime(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

// ─── Sub-components ───────────────────────────────────────────────────────────



/** Audio player shown above a question group */
function AudioPlayer({ url }: { url: string }) {
  return (
    <div className="mb-4 flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
      <Volume2 className="h-5 w-5 shrink-0 text-slate-500" />
      <audio controls className="h-8 w-full outline-none">
        <source src={url} />
        Trình duyệt không hỗ trợ audio.
      </audio>
    </div>
  );
}

/** Single MCQ radio option */
function MCQOption({
  choice,
  isSelected,
  onSelect,
  onTranslate,
}: {
  choice: ChoiceData;
  isSelected: boolean;
  onSelect: () => void;
  onTranslate?: (text: string) => Promise<string | null>;
}) {
  return (
    <label
      className={`flex cursor-pointer items-start gap-4 rounded-xl border p-4 transition-all hover:shadow-sm ${
        isSelected
          ? 'border-primary bg-primary/10 font-bold text-primary ring-1 ring-primary/30'
          : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
      }`}
    >
      <div
        className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition-colors ${
          isSelected ? 'border-primary bg-white' : 'border-slate-300'
        }`}
      >
        {isSelected && <div className="h-2.5 w-2.5 rounded-full bg-primary" />}
      </div>
      <input type="radio" className="hidden" checked={isSelected} onChange={onSelect} />
      <div className="flex items-baseline gap-2.5">
        <span className={`font-black ${isSelected ? 'text-primary' : 'text-slate-400'}`}>
          {choice.key}.
        </span>
        <TextHighlighter text={choice.content ?? ''} onTranslate={onTranslate} className="leading-relaxed text-slate-700" />
      </div>
    </label>
  );
}

/** Single MCQ_MULTI checkbox option */
function MCQMultiOption({
  choice,
  isChecked,
  onToggle,
  onTranslate,
}: {
  choice: ChoiceData;
  isChecked: boolean;
  onToggle: (checked: boolean) => void;
  onTranslate?: (text: string) => Promise<string | null>;
}) {
  return (
    <label
      className={`flex cursor-pointer items-center gap-3 rounded-xl border p-4 transition-all ${
        isChecked
          ? 'border-primary bg-primary/10 font-medium text-primary'
          : 'border-gray-200 bg-white hover:bg-gray-50'
      }`}
    >
      <div
        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border-2 transition-colors ${
          isChecked ? 'border-primary bg-primary' : 'border-slate-300 bg-white'
        }`}
      >
        {isChecked && (
          <svg className="h-3 w-3 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
          </svg>
        )}
      </div>
      <input type="checkbox" className="hidden" checked={isChecked} onChange={(e) => onToggle(e.target.checked)} />
      <div className="flex items-baseline gap-2.5">
        <span className={`font-black ${isChecked ? 'text-primary' : 'text-slate-400'}`}>
          {choice.key}.
        </span>
        <TextHighlighter text={choice.content ?? ''} onTranslate={onTranslate} className="leading-relaxed text-slate-700" />
      </div>
    </label>
  );
}

/** Renders the correct input widget for a given question type */
function QuestionInput({
  question,
  answers,
  onSingleAnswer,
  onMultiAnswer,
  onTranslate,
}: {
  question: FlatQuestion;
  answers: string[];
  onSingleAnswer: (qId: string, value: string) => void;
  onMultiAnswer: (qId: string, key: string, checked: boolean) => void;
  onTranslate?: (text: string) => Promise<string | null>;
}) {
  const { id, type, choices } = question;

  if (type === 'MCQ') {
    return (
      <div className="flex flex-col gap-3">
        {choices.map((c) => (
          <MCQOption
            key={c.key}
            choice={c}
            isSelected={answers[0] === c.key}
            onSelect={() => onSingleAnswer(id, c.key)}
            onTranslate={onTranslate}
          />
        ))}
      </div>
    );
  }

  if (type === 'MCQ_MULTI') {
    return (
      <div className="flex flex-col gap-3">
        {choices.map((c) => (
          <MCQMultiOption
            key={c.key}
            choice={c}
            isChecked={answers.includes(c.key)}
            onToggle={(checked) => onMultiAnswer(id, c.key, checked)}
            onTranslate={onTranslate}
          />
        ))}
      </div>
    );
  }

  if (type === 'Fill' || type === 'FillAny') {
    return (
      <input
        type="text"
        className="h-12 w-full rounded-xl border border-gray-300 bg-white px-5 font-medium text-gray-800 shadow-sm outline-none placeholder:text-gray-400 focus:border-primary focus:ring-2 focus:ring-primary"
        placeholder="Nhập câu trả lời của bạn..."
        value={answers[0] ?? ''}
        onChange={(e) => onSingleAnswer(id, e.target.value)}
      />
    );
  }

  if (type === 'Writing') {
    return (
      <textarea
        className="w-full resize-none rounded-xl border border-gray-300 bg-white p-5 font-medium text-gray-800 shadow-sm outline-none placeholder:text-gray-400 focus:border-primary focus:ring-2 focus:ring-primary"
        placeholder="Viết câu trả lời của bạn ở đây..."
        rows={8}
        value={answers[0] ?? ''}
        onChange={(e) => onSingleAnswer(id, e.target.value)}
      />
    );
  }

  return null;
}

// ─── Note Editor Sub-component ────────────────────────────────────────────────

function NoteEditor({
  questionId,
  initialNote,
  onSave,
  onCancel,
}: {
  questionId: string;
  initialNote: string;
  onSave: (questionId: string, note: string) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState(initialNote);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  return (
    <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
      <textarea
        ref={inputRef}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Ghi chú của bạn..."
        className="min-h-[60px] w-full resize-none rounded-md border border-slate-200 bg-white p-2 text-xs leading-relaxed text-slate-700 outline-none focus:border-primary focus:ring-1 focus:ring-primary"
      />
      <div className="mt-2 flex justify-end gap-2">
        <button
          onClick={onCancel}
          className="rounded-md px-3 py-1 text-xs font-medium text-slate-500 transition-colors hover:bg-slate-200"
        >
          <X className="mr-1 inline h-3 w-3" />
          Huỷ
        </button>
        <button
          onClick={() => onSave(questionId, text)}
          className="rounded-md bg-primary px-3 py-1 text-xs font-bold text-white transition-colors hover:bg-primary/90"
        >
          <Save className="mr-1 inline h-3 w-3" />
          Lưu
        </button>
      </div>
    </div>
  );
}

/** Tells the user whether their answers have reached the server. */
function SaveIndicator({ status }: { status: SyncStatus }) {
  if (status.state === 'error') {
    return (
      <p className="mb-3 flex items-start gap-1.5 text-xs font-semibold text-rose-600" role="alert">
        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        Chưa lưu được {status.failed.length} câu. Đang thử lại khi bạn nộp bài.
      </p>
    );
  }
  if (status.state === 'saving') {
    return (
      <p className="mb-3 flex items-center gap-1.5 text-xs font-semibold text-slate-500" aria-live="polite">
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Đang lưu…
      </p>
    );
  }
  return (
    <p className="mb-3 flex items-center gap-1.5 text-xs font-semibold text-emerald-600" aria-live="polite">
      <CheckCircle2 className="h-3.5 w-3.5" /> Đã lưu mọi câu trả lời
    </p>
  );
}

// ─── Main Component ───────────────────────────────────────────────────────────

export function TestInterface() {
  const params = useParams();
  const attemptId =
    typeof params?.id === 'string'
      ? params.id
      : Array.isArray(params?.id)
      ? params.id[0]
      : '';
  const router = useRouter();
  const { toast } = useToast();

  // ── State ──────────────────────────────────────────────────────────────────
  const [loading, setLoading] = useState(true);
  const [serverAttemptData, setServerAttemptData] = useState<any>(null);

  /** All questions in global display order (flat) */
  const [allQuestions, setAllQuestions] = useState<FlatQuestion[]>([]);

  const [timeLeft, setTimeLeft] = useState(0);
  const [activeQuestionId, setActiveQuestionId] = useState<string | null>(null);
  const [activePartId, setActivePartId] = useState<string | null>(null);


  const parts = useMemo(() => {
    const uniqueParts = new Map<string, { id: string; name: string }>();
    let partCounter = 1;
    for (const q of allQuestions) {
      const root = q.ancestorSections[0];
      if (root && !uniqueParts.has(root.id)) {
        uniqueParts.set(root.id, { id: root.id, name: root.name || `Part ${partCounter++}` });
      }
    }
    return Array.from(uniqueParts.values());
  }, [allQuestions]);

  /**
   * answersMap[questionId] = string[]
   * Matches AttemptResponse.answers from the API exactly.
   * MCQ        → ["B"]
   * MCQ_MULTI  → ["A", "C"]
   * Fill/FillAny/Writing → ["user typed text"]
   */
  const [answersMap, setAnswersMap] = useState<Record<string, string[]>>({});
  const [flagsMap, setFlagsMap] = useState<Record<string, boolean>>({});
  const [notesMap, setNotesMap] = useState<Record<string, string>>({});
  const [editingNoteFor, setEditingNoteFor] = useState<string | null>(null);
  const [showTracker, setShowTracker] = useState(true);
  // The panel toggle's size, measured from its content: an explicit width and height (not auto) is
  // what lets it animate both when the panel opens and when it closes. Never narrower than the
  // dictionary button under it (min-w-[48px] there), so the two always share a width.
  const [toggleSize, setToggleSize] = useState<{ w: number; h: number } | null>(null);
  const toggleObserver = useRef<ResizeObserver | null>(null);
  const toggleContentRef = useCallback((el: HTMLSpanElement | null) => {
    toggleObserver.current?.disconnect();
    toggleObserver.current = null;
    if (!el) return;
    const measure = () => {
      const w = Math.max(el.offsetWidth, 48);
      const h = el.offsetHeight;
      setToggleSize((prev) => (prev && prev.w === w && prev.h === h ? prev : { w, h }));
    };
    measure();
    toggleObserver.current = new ResizeObserver(measure);
    toggleObserver.current.observe(el);
  }, []);


  // Layout
  const containerRef = useRef<HTMLDivElement>(null);

  // Refs
  const timerIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const isSubmittingRef = useRef(false);
  const [saveStatus, setSaveStatus] = useState<SyncStatus>({ state: 'saved' });
  /**
   * Answer saves: one ordered, retried queue per question that sends only the latest value
   * (lib/answer-sync). Submit and leaving the page wait for it, so no answer is dropped.
   */
  const sync = useMemo(
    () =>
      new AnswerSync(
        {
          answer: (questionId, answer) =>
            ExamPracticeService.examPracticeGatewayControllerAnswerV1(attemptId, questionId, { answer }),
          remove: (questionId, answer) =>
            ExamPracticeService.examPracticeGatewayControllerRemoveAnswerV1(
              attemptId,
              questionId,
              answer === undefined ? {} : { answer },
            ),
        },
        { onStatus: setSaveStatus },
      ),
    [attemptId],
  );

  // ── Derived ────────────────────────────────────────────────────────────────
  const activeQuestion = allQuestions.find((q) => q.id === activeQuestionId) ?? null;

  /** Questions visible in the main panel = all questions belonging to activePartId */
  const visibleQuestions = activePartId
    ? allQuestions.filter((q) => q.ancestorSections[0]?.id === activePartId)
    : [];

  // ── Load ───────────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!attemptId) return;
    (async () => {
      try {
        setLoading(true);
        const response =
          await ExamPracticeService.examPracticeGatewayControllerGetAttemptSavedDataV1(attemptId);
        const data = response.data as any; // AttemptDataDto
        if (!data) return;
        setServerAttemptData(data);

        // Flatten nested SectionDataDto tree
        const { flatQuestions } = flattenAttemptData(data.sections ?? []);
        setAllQuestions(flatQuestions);
        if (flatQuestions.length > 0) {
          setActiveQuestionId(flatQuestions[0].id);
          setActivePartId(flatQuestions[0].ancestorSections[0]?.id || null);
        }

        // Timer — durationLimit is in SECONDS per AttemptDataDto
        if (data.durationLimit > 0) {
          const elapsedSec = (Date.now() - new Date(data.startedAt).getTime()) / 1000;
          setTimeLeft(Math.max(0, Math.floor(data.durationLimit - elapsedSec)));
        } else {
          setTimeLeft(Infinity); // Unlimited
        }

        // Restore saved answers — answers is string[] per ResponseDataDto
        const map: Record<string, string[]> = {};
        const flags: Record<string, boolean> = {};
        const notes: Record<string, string> = {};
        const kindOf = (questionId: string): AnswerKind =>
          flatQuestions.find((q) => q.id === questionId)?.type === 'MCQ_MULTI' ? 'multi' : 'single';
        (data.responses ?? []).forEach((r: any) => {
          map[r.questionId] = r.answers ?? [];
          sync.seed(r.questionId, kindOf(r.questionId), r.answers ?? []);
          if (r.isFlagged) flags[r.questionId] = true;
          if (r.note) notes[r.questionId] = r.note;
        });
        setAnswersMap(map);
        setFlagsMap(flags);
        setNotesMap(notes);
      } catch (err: any) {
        console.error('Failed to load attempt:', err);
        const status = err?.status ?? err?.body?.statusCode;
        if (status === 409) {
          // finished attempt: show its result instead of an empty test screen
          toast({ title: 'Bài thi này đã được nộp', description: 'Đang mở kết quả của bạn…' });
          router.replace(`/results/${attemptId}`);
          return;
        }
        toast({
          title: extractApiErrorMessage(err) || 'Không thể tải bài thi.',
          description: 'Đang quay lại lịch sử làm bài…',
          variant: 'destructive',
        });
        setTimeout(() => router.replace('/history'), 2500);
      } finally {
        setLoading(false);
      }
    })();
  }, [attemptId]);

  // ── Timer ──────────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!serverAttemptData || serverAttemptData.durationLimit <= 0) return;
    timerIntervalRef.current = setInterval(() => {
      setTimeLeft((t) => {
        if (t <= 1) {
          clearInterval(timerIntervalRef.current!);
          if (!isSubmittingRef.current) performSubmit(true);
          return 0;
        }
        return t - 1;
      });
    }, 1000);
    return () => clearInterval(timerIntervalRef.current!);
  }, [serverAttemptData]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Answer saving ─────────────────────────────────────────────────────────
  /** Send whatever is pending when the tab is hidden, and warn before leaving with unsaved answers. */
  useEffect(() => {
    const unregister = registerAttemptSync(attemptId, sync);
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') void sync.flushAll();
    };
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!sync.hasPending || isSubmittingRef.current) return;
      void sync.flushAll();
      e.preventDefault();
      e.returnValue = 'Một số câu trả lời đang được lưu. Bạn có chắc muốn rời khỏi?';
      return e.returnValue;
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      // Leaving the page inside the app (e.g. back to the exam page): send what is still waiting;
      // the registry lets that page wait for it before ending the attempt.
      unregister();
    };
  }, [sync, attemptId]);

  // ── Submit ─────────────────────────────────────────────────────────────────
  const performSubmit = useCallback(
    async (isAuto: boolean) => {
      if (isSubmittingRef.current || !attemptId) return;
      isSubmittingRef.current = true;
      try {
        // Every answer must reach the server before the attempt is closed.
        const flushed = await sync.flushAll();
        if (!flushed.ok && !isAuto) {
          toast({
            title: 'Một số câu trả lời chưa được lưu',
            description: 'Kiểm tra kết nối mạng rồi nộp lại. Bài làm của bạn vẫn còn trên trang này.',
            variant: 'destructive',
          });
          return;
        }
        clearInterval(timerIntervalRef.current!);
        await ExamPracticeService.examPracticeGatewayControllerEndAttemptV1(attemptId);
        sync.close();
        router.push(`/results/${attemptId}`);
      } catch (err) {
        console.error('Submit failed:', err);
        toast({ title: extractApiErrorMessage(err) || 'Không thể nộp bài. Vui lòng thử lại.' });
        if (isAuto) router.push(`/results/${attemptId}`);
      } finally {
        isSubmittingRef.current = false;
      }
    },
    [attemptId, router, sync, toast],
  );

  /** MCQ, Fill, FillAny, Writing: one value per question (empty clears it). */
  const handleSingleAnswer = useCallback(
    (questionId: string, value: string) => {
      setAnswersMap((prev) => ({ ...prev, [questionId]: value !== '' ? [value] : [] }));
      sync.set(questionId, 'single', [value]);
    },
    [sync],
  );

  /** MCQ_MULTI: toggles one key; the sync sends only the added/removed key. */
  const handleMultiAnswer = useCallback(
    (questionId: string, key: string, checked: boolean) => {
      setAnswersMap((prev) => {
        const current = prev[questionId] ?? [];
        const next = checked ? [...new Set([...current, key])] : current.filter((k) => k !== key);
        // idempotent (sets the desired answers), so a StrictMode double call is harmless
        sync.set(questionId, 'multi', next);
        return { ...prev, [questionId]: next };
      });
    },
    [sync],
  );

  // ── Flag / Note API calls ─────────────────────────────────────────────────
  const toggleFlag = useCallback(async (questionId: string) => {
    if (!attemptId) return;
    try {
      const res = await ExamPracticeService.examPracticeGatewayControllerToggleFlagV1(attemptId, questionId);
      const newState = (res.data as any)?.state ?? !flagsMap[questionId];
      setFlagsMap((prev) => ({ ...prev, [questionId]: newState }));
    } catch (err) {
      console.error('Toggle flag failed:', err);
    }
  }, [attemptId, flagsMap]);

  const saveNote = useCallback(async (questionId: string, note: string) => {
    if (!attemptId) return;
    try {
      await ExamPracticeService.examPracticeGatewayControllerAddNoteV1(attemptId, questionId, { note });
      setNotesMap((prev) => ({ ...prev, [questionId]: note }));
      setEditingNoteFor(null);
    } catch (err) {
      console.error('Save note failed:', err);
    }
  }, [attemptId]);

  // ── Translate ──────────────────────────────────────────────────────────────
  // from the browser (see translateToVietnamese): the server route is rate-limited by Google
  const handleTextTranslate = useCallback(async (text: string): Promise<string | null> => {
    if (!text) return null;
    try {
      return (await translateToVietnamese(text)) || null;
    } catch (err) {
      console.error('Translate error:', err);
      return null;
    }
  }, []);



  // ── Resizer (kept for containerRef usage) ─────────────────────────────────

  // ── Navigation ─────────────────────────────────────────────────────────────
  const scrollToQuestion = useCallback((qId: string) => {
    setActiveQuestionId(qId);
    document.getElementById(`q-${qId}`)?.scrollIntoView({ behavior: 'auto', block: 'center' });
  }, []);

  // ── Helpers for tracker ────────────────────────────────────────────────────
  const hasAnswer = useCallback(
    (qId: string) => {
      const a = answersMap[qId];
      return Array.isArray(a) && a.length > 0 && a[0] !== '';
    },
    [answersMap],
  );

  const answeredCount = allQuestions.filter((q) => hasAnswer(q.id)).length;

  // Group visibleQuestions by ownerSection — must be before any early return (Rules of Hooks)
  const questionGroups = useMemo(() => {
    const groups: Array<{ sectionId: string; section: SectionData; questions: FlatQuestion[] }> = [];
    for (const q of visibleQuestions) {
      const last = groups[groups.length - 1];
      if (last && last.sectionId === q.ownerSection.id) {
        last.questions.push(q);
      } else {
        groups.push({ sectionId: q.ownerSection.id, section: q.ownerSection, questions: [q] });
      }
    }
    return groups;
  }, [visibleQuestions]);

  // ── Loading screen ─────────────────────────────────────────────────────────
  if (loading) {
    return (
      <div role="status" aria-busy="true" aria-live="polite" className="flex flex-row gap-4 bg-slate-50 p-4 font-sans h-dvh overflow-hidden animate-pulse motion-reduce:animate-none">
        <span className="sr-only">Đang tải bài thi…</span>
        {/* Left panel skeleton */}
        <div className="flex flex-1 flex-col rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
          {/* Header tabs */}
          <div className="flex items-center gap-2 border-b border-slate-100 px-4 py-3">
            <div className="h-7 w-20 rounded-md bg-slate-200" />
            <div className="h-7 w-24 rounded-md bg-slate-200" />
            <div className="h-7 w-20 rounded-md bg-slate-200" />
          </div>
          {/* Directive / passage skeleton */}
          <div className="space-y-3 p-6">
            <div className="h-4 w-3/4 rounded bg-slate-200" />
            <div className="h-4 w-full rounded bg-slate-200" />
            <div className="h-4 w-5/6 rounded bg-slate-200" />
            <div className="h-4 w-2/3 rounded bg-slate-200" />
          </div>
          {/* Question card skeleton */}
          <div className="mx-6 mb-4 space-y-3 rounded-xl border border-slate-100 p-4">
            <div className="flex items-center gap-3">
              <div className="h-7 w-7 rounded-full bg-slate-200" />
              <div className="h-4 flex-1 rounded bg-slate-200" />
            </div>
            <div className="ml-10 space-y-2">
              <div className="flex items-center gap-3 rounded-xl border border-slate-100 p-4">
                <div className="h-5 w-5 rounded-full bg-slate-200" />
                <div className="h-4 w-2/3 rounded bg-slate-200" />
              </div>
              <div className="flex items-center gap-3 rounded-xl border border-slate-100 p-4">
                <div className="h-5 w-5 rounded-full bg-slate-200" />
                <div className="h-4 w-1/2 rounded bg-slate-200" />
              </div>
              <div className="flex items-center gap-3 rounded-xl border border-slate-100 p-4">
                <div className="h-5 w-5 rounded-full bg-slate-200" />
                <div className="h-4 w-3/5 rounded bg-slate-200" />
              </div>
            </div>
          </div>
        </div>
        {/* Right panel skeleton */}
        <div className="flex w-72 flex-col gap-4">
          <div className="flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex flex-col items-center gap-2 p-6 border-b border-slate-100">
              <div className="h-3 w-28 rounded bg-slate-200" />
              <div className="h-10 w-20 rounded bg-slate-200" />
            </div>
            <div className="p-5">
              <div className="h-14 w-full rounded-xl bg-slate-200" />
            </div>
            <div className="flex items-center justify-between border-t border-slate-100 px-5 py-3">
              <div className="h-6 w-16 rounded-full bg-slate-200" />
              <div className="h-6 w-20 rounded-full bg-slate-200" />
            </div>
          </div>
          <div className="flex-1 rounded-2xl border border-slate-200 bg-white shadow-sm p-5">
            <div className="grid grid-cols-5 gap-2.5">
              {Array.from({ length: 10 }).map((_, i) => (
                <div key={i} className="h-10 w-10 rounded-lg bg-slate-200" />
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <DictionaryProvider>
    <div
      className="flex flex-row gap-4 bg-slate-50 p-4 font-sans h-dvh overflow-hidden"
      ref={containerRef}
    >
      {/* ── QUESTIONS PANEL (left, independent scroll) ──────────────────── */}
      <div className="flex flex-1 flex-col rounded-2xl border border-slate-200 bg-white shadow-sm overflow-y-auto">
        {/* Header: Part tabs + Highlight toggle */}
        <div className="flex items-center border-b border-slate-100 bg-white px-4 py-2 gap-3 rounded-t-2xl">
          {/* Part tabs */}
          <div className="flex flex-1 overflow-x-auto gap-2 scrollbar-hide">
            {parts.map((part) => (
              <button
                key={part.id}
                onClick={() => {
                  setActivePartId(part.id);
                  const firstQ = allQuestions.find((q) => q.ancestorSections[0]?.id === part.id);
                  if (firstQ) {
                    setActiveQuestionId(firstQ.id);
                    setTimeout(() => {
                      document.getElementById(`q-${firstQ.id}`)?.scrollIntoView({ behavior: 'auto', block: 'start' });
                    }, 50);
                  }
                }}
                className={`flex-shrink-0 px-3 py-1.5 text-xs font-semibold rounded-md transition-all ${
                  activePartId === part.id
                    ? 'bg-primary/10 text-primary ring-1 ring-primary/30'
                    : 'bg-white text-slate-500 border border-slate-200 hover:bg-slate-50 hover:text-slate-700'
                }`}
              >
                {part.name}
              </button>
            ))}
          </div>

        </div>

        {/* Questions area */}
        <div id="questions-container" className="bg-white px-6 py-5">
          <div className="flex flex-col gap-6">
            {questionGroups.map((group, groupIdx) => {
              // Audio URL for this section group
              const groupAudioUrl = group.section.fileUrls?.find((u) =>
                u.match(/\.(mp3|wav|ogg|m4a)(\?.*)?$/i),
              );
              // Image URLs attached to the section group itself
              const groupImageUrls = group.section.fileUrls?.filter((u) => isImageUrl(u)) ?? [];
              // Directive for this section group
              const hasDirective = group.section.directive?.trim();
              // If the section has images, use a split layout: images left, questions right
              const hasSectionImages = groupImageUrls.length > 0;

              return (
                <React.Fragment key={group.sectionId}>
                  {/* ── Thick divider between question groups ── */}
                  {groupIdx > 0 && (
                    <hr className="my-2 border-t-4 border-slate-300" />
                  )}
                  <div className="flex flex-col gap-3">
                  {/* Sticky directive + media for this section */}
                  {(groupAudioUrl || (hasDirective && group.section.type !== 'audio-script')) && (
                  <div className="sticky top-0 z-10 bg-white rounded-xl space-y-3">
                  {/* Group audio */}
                  {groupAudioUrl && <AudioPlayer url={formatMediaUrl(groupAudioUrl)} />}

                  {/* Group directive */}
                  {hasDirective && group.section.type !== 'audio-script' && (
                    <TextHighlighter 
                      text={group.section.directive} 
                      onTranslate={handleTextTranslate}
                      className="rounded-xl border border-primary/20 bg-primary/10 px-4 py-3 text-sm leading-relaxed text-slate-700"
                    />
                  )}
                  </div>
                  )}

                  {hasSectionImages ? (
                    /* ── Split layout: section image(s) LEFT, questions RIGHT ── */
                    <div className="flex gap-0 rounded-xl border border-slate-100 overflow-hidden">
                      {/* Left: images stacked vertically */}
                      <div className="w-[45%] shrink-0 border-r border-slate-100 bg-slate-50 overflow-y-auto">
                        <div className="flex flex-col">
                          {groupImageUrls.map((url) => (
                            <img
                              key={url}
                              src={formatMediaUrl(url)}
                              srcSet={toSrcSet(variantsFor(url, group.section.files))}
                              sizes={SPLIT_IMAGE_SIZES}
                              alt=""
                              className="w-full object-contain"
                            />
                          ))}
                        </div>
                      </div>
                      {/* Right: questions */}
                      <div className="flex flex-1 flex-col gap-3 p-4">
                        {group.questions.map((q) => {
                          const isActive = q.id === activeQuestionId;
                          const qAnswers = answersMap[q.id] ?? [];
                          const qAudioUrls = q.fileUrls?.filter((u) => u.match(/\.(mp3|wav|ogg|m4a)(\?.*)?$/i)) ?? [];

                          return (
                            <div
                              key={q.id}
                              id={`q-${q.id}`}
                              className={`rounded-xl border transition-all ${
                                isActive
                                  ? 'border-primary/30 bg-primary/5 shadow-sm ring-1 ring-primary/20'
                                  : 'border-slate-100 bg-white hover:border-primary/30'
                              }`}
                              onClick={() => setActiveQuestionId(q.id)}
                            >
                              <div className="flex gap-4 p-4">
                                <div className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-black mt-0.5 ${
                                  isActive ? 'bg-primary text-white' : 'border border-slate-200 bg-white text-slate-600'
                                }`}>{q.globalIndex}</div>
                                <div className="flex-1">
                                  {q.content && (
                                    <TextHighlighter text={q.content} onTranslate={handleTextTranslate} className="mb-3 text-sm font-medium leading-relaxed text-slate-800" />
                                  )}
                                  {qAudioUrls.map((url) => <audio key={url} controls src={formatMediaUrl(url)} className="w-full mb-3" />)}
                                  <QuestionInput question={q} answers={qAnswers} onSingleAnswer={handleSingleAnswer} onMultiAnswer={handleMultiAnswer} onTranslate={handleTextTranslate} />
                                  {editingNoteFor === q.id && (
                                    <NoteEditor
                                      questionId={q.id}
                                      initialNote={notesMap[q.id] ?? ''}
                                      onSave={saveNote}
                                      onCancel={() => setEditingNoteFor(null)}
                                    />
                                  )}
                                </div>
                                <div className="flex flex-col gap-1.5 pt-1">
                                  <button
                                    onClick={(e) => { e.stopPropagation(); toggleFlag(q.id); }}
                                    title={flagsMap[q.id] ? 'Bỏ gắn cờ' : 'Gắn cờ'}
                                    className={`rounded p-0.5 transition-colors hover:bg-slate-100 ${flagsMap[q.id] ? 'text-red-500' : 'text-slate-400'}`}
                                  >
                                    <Flag className={`h-3.5 w-3.5 ${flagsMap[q.id] ? 'fill-red-500' : ''}`} />
                                  </button>
                                  <button
                                    onClick={(e) => { e.stopPropagation(); setEditingNoteFor(editingNoteFor === q.id ? null : q.id); }}
                                    title={notesMap[q.id] ? 'Sửa ghi chú' : 'Thêm ghi chú'}
                                    className={`rounded p-0.5 transition-colors hover:bg-slate-100 ${notesMap[q.id] ? 'text-primary' : 'text-slate-400'}`}
                                  >
                                    <MessageSquare className={`h-3.5 w-3.5 ${notesMap[q.id] ? 'fill-primary/20' : ''}`} />
                                  </button>
                                </div>
                              </div>

                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    /* ── Stacked layout: questions one by one ── */
                    <div className="flex flex-col gap-4">
                      {group.questions.map((q) => {
                        const isActive = q.id === activeQuestionId;
                        const qAnswers = answersMap[q.id] ?? [];
                        const qImageUrls = q.fileUrls?.filter((u) => isImageUrl(u)) ?? [];
                        const qAudioUrls = q.fileUrls?.filter((u) => u.match(/\.(mp3|wav|ogg|m4a)(\?.*)?$/i)) ?? [];
                        const hasQImage = qImageUrls.length > 0;

                        return (
                          <div
                            key={q.id}
                            id={`q-${q.id}`}
                            className={`rounded-xl border transition-all ${
                              isActive
                                ? 'border-primary/30 bg-primary/5 shadow-sm ring-1 ring-primary/20'
                                : 'border-slate-100 bg-white hover:border-primary/30'
                            }`}
                            onClick={() => setActiveQuestionId(q.id)}
                          >
                            {hasQImage ? (
                              // Per-question split: image left, choices right
                              <div className="flex gap-0">
                                <div className="w-[45%] shrink-0 overflow-hidden rounded-l-xl border-r border-slate-100 bg-slate-50">
                                  <div className="flex flex-col">
                                    {qImageUrls.map((url) => (
                                      <img
                                        key={url}
                                        src={formatMediaUrl(url)}
                                        srcSet={toSrcSet(variantsFor(url, q.files))}
                                        sizes={SPLIT_IMAGE_SIZES}
                                        alt=""
                                        className="w-full object-cover"
                                      />
                                    ))}
                                  </div>
                                </div>
                                <div className="flex flex-1 flex-col gap-4 p-5">
                                  <div className="flex items-start gap-3">
                                    <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-black ${
                                      isActive
                                      ? 'bg-primary text-white' : 'border border-slate-200 bg-white text-slate-600'
                                    }`}>{q.globalIndex}</div>
                                    <div className="flex-1">
                                      {q.content && (
                                        <TextHighlighter text={q.content} onTranslate={handleTextTranslate} className="text-sm font-medium leading-relaxed text-slate-800" />
                                      )}
                                    </div>
                                    <div className="flex flex-col gap-1.5 pt-1">
                                      <button
                                        onClick={(e) => { e.stopPropagation(); toggleFlag(q.id); }}
                                        title={flagsMap[q.id] ? 'Bỏ gắn cờ' : 'Gắn cờ'}
                                        className={`rounded p-0.5 transition-colors hover:bg-slate-100 ${flagsMap[q.id] ? 'text-red-500' : 'text-slate-400'}`}
                                      >
                                        <Flag className={`h-3.5 w-3.5 ${flagsMap[q.id] ? 'fill-red-500' : ''}`} />
                                      </button>
                                      <button
                                        onClick={(e) => { e.stopPropagation(); setEditingNoteFor(editingNoteFor === q.id ? null : q.id); }}
                                        title={notesMap[q.id] ? 'Sửa ghi chú' : 'Thêm ghi chú'}
                                        className={`rounded p-0.5 transition-colors hover:bg-slate-100 ${notesMap[q.id] ? 'text-primary' : 'text-slate-400'}`}
                                      >
                                        <MessageSquare className={`h-3.5 w-3.5 ${notesMap[q.id] ? 'fill-primary/20' : ''}`} />
                                      </button>
                                    </div>
                                  </div>
                                  {qAudioUrls.map((url) => <audio key={url} controls src={formatMediaUrl(url)} className="w-full mt-1" />)}
                                  <QuestionInput question={q} answers={qAnswers} onSingleAnswer={handleSingleAnswer} onMultiAnswer={handleMultiAnswer} onTranslate={handleTextTranslate} />
                                  {editingNoteFor === q.id && (
                                    <NoteEditor
                                      questionId={q.id}
                                      initialNote={notesMap[q.id] ?? ''}
                                      onSave={saveNote}
                                      onCancel={() => setEditingNoteFor(null)}
                                    />
                                  )}
                                </div>
                              </div>
                            ) : (
                              // Normal stacked
                              <div className="flex gap-4 p-5">
                                <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-black mt-0.5 ${
                                  isActive ? 'bg-primary text-white' : 'border border-slate-200 bg-white text-slate-600'
                                }`}>{q.globalIndex}</div>
                                <div className="flex-1">
                                  {q.content && (
                                    <TextHighlighter text={q.content} onTranslate={handleTextTranslate} className="mb-3 text-sm font-medium leading-relaxed text-slate-800" />
                                  )}
                                  {qAudioUrls.map((url) => <audio key={url} controls src={formatMediaUrl(url)} className="w-full mb-3" />)}
                                  <QuestionInput question={q} answers={qAnswers} onSingleAnswer={handleSingleAnswer} onMultiAnswer={handleMultiAnswer} onTranslate={handleTextTranslate} />
                                  {editingNoteFor === q.id && (
                                    <NoteEditor
                                      questionId={q.id}
                                      initialNote={notesMap[q.id] ?? ''}
                                      onSave={saveNote}
                                      onCancel={() => setEditingNoteFor(null)}
                                    />
                                  )}
                                </div>
                                <div className="flex flex-col gap-1.5 pt-1">
                                  <button
                                    onClick={(e) => { e.stopPropagation(); toggleFlag(q.id); }}
                                    title={flagsMap[q.id] ? 'Bỏ gắn cờ' : 'Gắn cờ'}
                                    className={`rounded p-0.5 transition-colors hover:bg-slate-100 ${flagsMap[q.id] ? 'text-red-500' : 'text-slate-400'}`}
                                  >
                                    <Flag className={`h-3.5 w-3.5 ${flagsMap[q.id] ? 'fill-red-500' : ''}`} />
                                  </button>
                                  <button
                                    onClick={(e) => { e.stopPropagation(); setEditingNoteFor(editingNoteFor === q.id ? null : q.id); }}
                                    title={notesMap[q.id] ? 'Sửa ghi chú' : 'Thêm ghi chú'}
                                    className={`rounded p-0.5 transition-colors hover:bg-slate-100 ${notesMap[q.id] ? 'text-primary' : 'text-slate-400'}`}
                                  >
                                    <MessageSquare className={`h-3.5 w-3.5 ${notesMap[q.id] ? 'fill-primary/20' : ''}`} />
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
                </React.Fragment>
              );
            })}

            {/* Next Part Button */}
            {parts.findIndex((p) => p.id === activePartId) !== -1 && parts.findIndex((p) => p.id === activePartId) < parts.length - 1 && (
              <div className="mt-4 flex justify-end border-t border-slate-100 pt-5">
                <button
                  onClick={() => {
                    const currentIndex = parts.findIndex((p) => p.id === activePartId);
                    if (currentIndex !== -1 && currentIndex < parts.length - 1) {
                      const nextPart = parts[currentIndex + 1];
                      setActivePartId(nextPart.id);
                      const firstQ = allQuestions.find((q) => q.ancestorSections[0]?.id === nextPart.id);
                      if (firstQ) setActiveQuestionId(firstQ.id);
                    }
                  }}
                  className="flex items-center gap-2 rounded-lg bg-primary px-5 py-2.5 text-sm font-bold text-white shadow-sm transition-all hover:bg-primary/90"
                >
                  TIẾP THEO <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ── TRACKER PANEL (right, collapsible, independent scroll) ──────── */}
      <div className="relative flex shrink-0 h-full overflow-y-auto">
        <div className={`transition-all duration-300 ease-in-out ${showTracker ? 'w-72' : 'w-0 overflow-hidden'}`}>
          <div className="flex w-72 flex-col gap-4">
         
        {/* Header: Timer, Submit, Progress */}
        <div className="flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm shrink-0 sticky top-0 z-20">
          {/* Timer */}
          <div className="relative overflow-hidden border-b border-slate-100 bg-muted/30 p-6 text-center">
            <Clock className="absolute -right-4 -top-4 h-24 w-24 rotate-12 text-primary-foreground/80" />
            <div className="mb-1 flex items-center justify-center gap-2 text-xs font-bold uppercase tracking-widest text-primary/80">
              Thời gian còn lại
            </div>
            <div
              className={`mt-2 font-mono text-5xl font-black tabular-nums tracking-wider drop-shadow-sm ${
                timeLeft < 300 && timeLeft !== Infinity ? 'animate-pulse text-rose-600' : 'text-slate-800'
              }`}
            >
              {timeLeft === Infinity ? '∞' : formatTime(timeLeft)}
            </div>
          </div>

          {/* Submit */}
          <div className="bg-white p-5">
            <SaveIndicator status={saveStatus} />
            <Button
              onClick={() => performSubmit(false)}
              className="flex h-14 w-full items-center justify-center gap-2 rounded-xl border-0 bg-primary font-extrabold uppercase tracking-widest text-white shadow-md transition-all hover:-translate-y-0.5 hover:bg-primary/90 hover:shadow-lg"
            >
              <Send className="h-4 w-4" /> Nộp bài
            </Button>
          </div>

          {/* Progress */}
          <div className="flex items-center justify-between bg-slate-50 border-t border-slate-100 px-5 py-3">
            <span className="rounded-full bg-slate-200 px-3 py-1 text-xs font-bold uppercase tracking-wider text-slate-600">
              {allQuestions.length} câu
            </span>
            <span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-bold uppercase tracking-wider text-primary">
              Đã làm {answeredCount}
            </span>
          </div>
        </div>

        {/* Question grid by Part (Study4-like sticky + internal scroll) */}
        <div className="flex flex-col rounded-2xl border border-slate-200 bg-white shadow-sm p-5 flex-1 min-h-0">
          <div className="flex flex-col gap-6">
            {parts.map((part) => {
              const partQuestions = allQuestions.filter(q => q.ancestorSections[0]?.id === part.id);
              if (partQuestions.length === 0) return null;
              
              return (
                <div key={part.id}>
                  <h3 className="mb-3 text-xs font-bold uppercase tracking-widest text-slate-500">
                    {part.name}
                  </h3>
                  <div className="grid grid-cols-5 gap-2.5">
                    {partQuestions.map((q) => {
                      const done = hasAnswer(q.id);
                      const active = q.id === activeQuestionId;
                      return (
                        <button
                          key={q.id}
                          onClick={() => {
                            setActivePartId(part.id);
                            setActiveQuestionId(q.id);
                            setTimeout(() => {
                              const el = document.getElementById(`q-${q.id}`);
                              el?.scrollIntoView({ behavior: 'auto', block: 'start' });
                            }, 50);
                          }}
                          className={`relative flex h-10 w-10 items-center justify-center rounded-lg text-xs font-bold shadow-sm transition-all ${
                            active
                              ? 'z-10 scale-110 border-0 bg-primary font-black text-white ring-2 ring-primary/30 ring-offset-1 shadow-md'
                              : done
                              ? 'border border-primary/30 bg-primary/10 text-primary hover:bg-primary/20'
                              : 'border border-slate-200 bg-white text-slate-500 hover:border-slate-300 hover:bg-slate-50 hover:text-slate-700'
                          }`}
                        >
                          {q.globalIndex}
                          {flagsMap[q.id] && (
                            <Flag className="absolute -top-1 -right-1 h-3 w-3 fill-red-500 text-red-500" />
                          )}
                          {done && !active && (
                            <div className="absolute -bottom-1 -right-1 h-3 w-3 rounded-full border-2 border-slate-50 bg-primary/80" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

      </div>
    </div>

    {/* Floating toggle (always visible, fixed position). Solid colour in both states so it is easy
        to find; collapsed, it also shows the time left and the progress, so hiding the panel never
        hides the clock. Red under 5 minutes, like the big timer. The dictionary button sits right
        under it; the column stretches both to the wider one so they share a width. */}
    <div className="fixed right-0 top-1/2 z-50 flex -translate-y-1/2 flex-col items-stretch gap-2">
    <button
      type="button"
      onClick={() => setShowTracker(!showTracker)}
      aria-expanded={showTracker}
      aria-label={
        showTracker ? 'Thu gọn bảng điều khiển'
        : `Hiện bảng điều khiển (còn ${timeLeft === Infinity ? 'không giới hạn' : formatTime(timeLeft)}, ${
            saveStatus.state === 'error' ? `chưa lưu được ${saveStatus.failed.length} câu`
            : saveStatus.state === 'saving' ? 'đang lưu'
            : 'đã lưu mọi câu trả lời'
          })`
      }
      title={showTracker ? 'Thu gọn bảng điều khiển' : 'Hiện bảng điều khiển'}
      style={toggleSize ? { width: toggleSize.w, height: toggleSize.h } : undefined}
      className={`flex items-center justify-center overflow-hidden rounded-l-xl text-white shadow-lg ring-2 ring-white transition-[width,height,background-color] duration-300 ease-in-out motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/40 ${
        timeLeft < 300 && timeLeft !== Infinity ? 'bg-rose-600 hover:bg-rose-700' : 'bg-primary hover:bg-primary/90'
      } ${!showTracker && saveStatus.state === 'error' ? 'ring-amber-400' : ''}`}
    >
      {/* sized by its content (w-max, so the button's animated width never squeezes it) */}
      <span
        ref={toggleContentRef}
        className={`flex w-max shrink-0 flex-col items-center ${showTracker ? 'px-1 py-[22px]' : 'gap-1 px-2 py-3'}`}
      >
      {showTracker ? (
        <ChevronRight className="h-5 w-5" strokeWidth={2.5} />
      ) : (
        <>
          <ChevronLeft className="h-4 w-4" strokeWidth={2.5} />
          <Clock className="h-4 w-4 opacity-90" />
          <span
            className={`font-mono text-xs font-bold tabular-nums ${timeLeft < 300 && timeLeft !== Infinity ? 'animate-pulse' : ''}`}
          >
            {timeLeft === Infinity ? '∞' : formatTime(timeLeft)}
          </span>
          <span className="text-[10px] font-semibold tabular-nums opacity-90">
            {answeredCount}/{allQuestions.length}
          </span>
          {/* the save state, as in the open panel: answers are saved as you go */}
          <span
            className={`mt-0.5 flex flex-col items-center gap-0.5 border-t border-white/30 pt-1 text-[9px] font-bold leading-none ${
              saveStatus.state === 'error' ? 'text-amber-200' : ''
            }`}
          >
            {saveStatus.state === 'error' ?
              <>
                <AlertTriangle className="h-3.5 w-3.5" />
                Chưa lưu
                <span className="tabular-nums">{saveStatus.failed.length} câu</span>
              </>
            : saveStatus.state === 'saving' ?
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Đang lưu
              </>
            : <>
                <CheckCircle2 className="h-3.5 w-3.5" />
                Đã lưu
              </>
            }
          </span>
        </>
      )}
      </span>
    </button>
    <DictionaryLauncherButton />
    </div>
  </div>
    </div>
    </DictionaryProvider>
  );
}
