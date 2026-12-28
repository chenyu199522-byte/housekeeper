/*! Modified by YU for Housekeeper. Based on KatanOS by Kevin Ricchiuto (Apache-2.0). */
import {useAIContext} from '../services/aiContext';
import SettingsSelect from "../components/SettingsSelect";
import PageAppearanceEditor from '../components/appearance/PageAppearanceEditor';
import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import FinanceFilterMenu from '../components/FinanceFilterMenu';
import './journal-polish.css';
import { registerPendingEdit } from '../services/pendingEdits';
import { useRecordNavigation } from '../services/useRecordNavigation';
import {
  BookOpen,
  Calendar as CalIcon,
  PanelLeftClose,
  PanelLeftOpen,
  Check,
  Copy,
  RefreshCw,
  LoaderCircle,
  Lightbulb,
  Link2,
  List,
  ListOrdered,
  Plus,
  Quote,
  Save,
  Search,
  SmilePlus,
  Sparkles,
  Strikethrough,
  Trash2,
  X,
  Type,
  Underline,
  Bold,
  Italic,
  AlignLeft,
  AlignCenter,
  AlignRight,
  AlignJustify,
  Heading1,
  Heading2,
  Heading3,
  Code,
  Palette,
  Highlighter,
  Eraser,
} from 'lucide-react';
import { User, JournalEntry } from '../types';
import { db } from '../services/db';
import { getTranslationValue } from '../services/translations';
import { useTranslation } from '../services/useTranslation';
import EmojiPicker from '../components/EmojiPicker';
import EmojiGlyph from '../components/EmojiGlyph';
import ColorPicker from '../components/ColorPicker';
import ModalPortal from '../components/ModalPortal';
import emojiData from '../assets/emoji-data.json';
interface JournalProps {
  user: User;
}

type EmojiDataEntry = {
  unified: string;
  skin_variations?: Array<{ unified: string }>;
};

const DEFAULT_MOODS: { id: string; emoji: string }[] = [
  { id: 'happy', emoji: '😊' },
  { id: 'energetic', emoji: '⚡' },
  { id: 'neutral', emoji: '😐' },
  { id: 'stressed', emoji: '😫' },
  { id: 'sad', emoji: '😔' },
];

const FONT_OPTIONS = [
  { id: 'inter', label: 'Inter', value: 'Inter' },
  { id: 'outfit', label: 'Outfit', value: 'Outfit' },
  { id: 'press-start', label: 'Press Start 2P', value: '"Press Start 2P"' },
  { id: 'serif', label: 'Serif', value: 'serif' },
  { id: 'mono', label: 'Mono', value: 'monospace' },
];

const FONT_SIZE_OPTIONS = [
  { id: '1', label: '12', value: '1' },
  { id: '2', label: '14', value: '2' },
  { id: '3', label: '16', value: '3' },
  { id: '4', label: '18', value: '4' },
  { id: '5', label: '22', value: '5' },
  { id: '6', label: '26', value: '6' },
  { id: '7', label: '32', value: '7' },
];

const unifiedToEmoji = (unified: string) => {
  const codepoints = unified.split('-').map((code) => parseInt(code, 16));
  return String.fromCodePoint(...codepoints);
};

const buildEmojiList = (data: EmojiDataEntry[]) => {
  const set = new Set<string>();
  data.forEach((entry) => {
    if (entry.unified) set.add(unifiedToEmoji(entry.unified));
    entry.skin_variations?.forEach((variation) => {
      if (variation.unified) set.add(unifiedToEmoji(variation.unified));
    });
  });
  return Array.from(set);
};

const escapeRegex = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const EMOJI_LIST = buildEmojiList(emojiData as EmojiDataEntry[]);
const EMOJI_PATTERN = EMOJI_LIST.map(escapeRegex)
  .sort((a, b) => b.length - a.length)
  .join('|');
const EMOJI_REGEX = EMOJI_PATTERN ? new RegExp(EMOJI_PATTERN, 'g') : null;

const sanitizePlainText = (text: string) =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const isProbablyHtml = (value: string) => /<\/?[a-z][\s\S]*>/i.test(value);

const toEditorHtml = (value: string) => {
  if (!value) return '';
  if (isProbablyHtml(value)) return value;
  return sanitizePlainText(value).replace(/\n/g, '<br />');
};

const createEmojiSpanHtml = (emoji: string) => {
  const escaped = sanitizePlainText(emoji);
  return `<span class="journal-emoji" contenteditable="false" data-emoji="${escaped}">${escaped}</span>`;
};

const normalizeJournalHtml = (value: string) => {
  const html = toEditorHtml(value);
  if (!EMOJI_REGEX) return html;
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  doc.querySelectorAll('img, .journal-media').forEach((node) => node.remove());
  // Legacy entries store the character in data-emoji and the image URL in style.
  doc.querySelectorAll('span[data-emoji]').forEach(node => {
    node.removeAttribute('style');
    node.textContent = node.getAttribute('data-emoji') || '';
  });
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  const textNodes: Text[] = [];
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (node.nodeValue && !node.parentElement?.closest('[data-emoji]')) textNodes.push(node);
  }

  textNodes.forEach((node) => {
    const text = node.nodeValue || '';
    EMOJI_REGEX.lastIndex = 0;
    if (!EMOJI_REGEX.test(text)) return;
    EMOJI_REGEX.lastIndex = 0;
    const fragment = doc.createDocumentFragment();
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = EMOJI_REGEX.exec(text)) !== null) {
      const matchIndex = match.index;
      if (matchIndex > lastIndex) {
        fragment.appendChild(doc.createTextNode(text.slice(lastIndex, matchIndex)));
      }
      const span = doc.createElement('span');
      const emoji = match[0];
      span.setAttribute('class', 'journal-emoji');
      span.setAttribute('contenteditable', 'false');
      span.setAttribute('data-emoji', emoji);
      span.textContent = emoji;
      fragment.appendChild(span);
      fragment.appendChild(doc.createTextNode(' '));
      lastIndex = matchIndex + emoji.length;
    }
    if (lastIndex < text.length) {
      fragment.appendChild(doc.createTextNode(text.slice(lastIndex)));
    }
    node.parentNode?.replaceChild(fragment, node);
  });

  return doc.body.innerHTML;
};

const journalDocument = (value: string) => new DOMParser().parseFromString(toEditorHtml(value), 'text/html');

const readJournalText = (doc: Document, includeEmoji: boolean) => {
  // textContent joins adjacent blocks. Preserve word boundaries from Enter,
  // pasted paragraphs and lists, while allowing words split by inline markup.
  doc.querySelectorAll('br,p,div,li,h1,h2,h3,h4,h5,h6,blockquote,pre,td,th').forEach(node => {
    node.before(' ');
    node.after(' ');
  });
  doc.querySelectorAll('span[data-emoji]').forEach(node => {
    node.replaceWith(includeEmoji ? node.getAttribute('data-emoji') || ' ' : ' ');
  });
  return (doc.body.textContent || '').replace(/\s+/g, ' ').trim();
};

const extractPlainText = (value: string, includeEmoji: boolean) =>
  value ? readJournalText(journalDocument(value), includeEmoji) : '';

const measureJournalContent = (value: string, lang: string) => {
  if (!value) return { wordCount: 0, emojiCount: 0, hasContent: false };
  // A plain paragraph or keyboard input needs no detached HTML document.
  // Markup, entities and embedded emoji keep the full editor parser.
  const simple = value.replace(/<\/?(?:p|br|div)\s*\/?>/gi, ' ');
  const doc = /[<&\0]/.test(simple) ? journalDocument(value) : null;
  let emojiCount = doc?.querySelectorAll('span[data-emoji]').length ?? 0;
  let text = doc ? readJournalText(doc, false) : simple.replace(/\s+/g, ' ').trim();
  const hasContent = text.length > 0 || emojiCount > 0;
  // Native keyboard and paste can still contain Unicode emoji before saving.
  if (EMOJI_REGEX) text = text.replace(EMOJI_REGEX, () => { emojiCount++; return ' '; });
  let hanCount = 0;
  if (lang === 'zh') text = text.replace(/\p{Script=Han}/gu, () => { hanCount++; return ' '; });
  const words = text.match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:['’][\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*/gu);
  return { wordCount: hanCount + (words?.length ?? 0), emojiCount, hasContent };
};

// Plain text and simple paragraphs need no DOM allocation. Rich entries keep
// the same block boundaries and entity decoding as the editor and word count.
const journalPreview = (value: string) => {
  const simple = value.replace(/<\/?(?:p|br|div)\s*\/?>/gi, ' ');
  let text = /[<&]/.test(simple) ? extractPlainText(value, false) : simple;
  if (EMOJI_REGEX) text = text.replace(EMOJI_REGEX, ' ');
  return text.replace(/\s+/g, ' ').trim();
};

const saveLabels = {
  zh: { saving: '正在保存…', failed: '保存失败，草稿仍在此页', retry: '重试保存', copy: '复制草稿', copied: '已复制', copyError: '无法复制，请手动选中正文复制。' },
  en: { saving: 'Saving…', failed: 'Save failed. Your draft is still here.', retry: 'Retry save', copy: 'Copy draft', copied: 'Copied', copyError: 'Select and copy the text manually.' },
  fr: { saving: 'Enregistrement…', failed: 'Échec de l’enregistrement. Votre brouillon est toujours ici.', retry: 'Réessayer', copy: 'Copier le brouillon', copied: 'Copié', copyError: 'Sélectionnez et copiez le texte manuellement.' },
  de: { saving: 'Speichern…', failed: 'Speichern fehlgeschlagen. Dein Entwurf ist noch hier.', retry: 'Erneut speichern', copy: 'Entwurf kopieren', copied: 'Kopiert', copyError: 'Markiere und kopiere den Text manuell.' },
  es: { saving: 'Guardando…', failed: 'No se pudo guardar. El borrador sigue aquí.', retry: 'Reintentar', copy: 'Copiar borrador', copied: 'Copiado', copyError: 'Selecciona y copia el texto manualmente.' },
  it: { saving: 'Salvataggio…', failed: 'Salvataggio non riuscito. La bozza è ancora qui.', retry: 'Riprova', copy: 'Copia bozza', copied: 'Copiata', copyError: 'Seleziona e copia il testo manualmente.' },
};
type SavePhase = 'saved' | 'dirty' | 'saving' | 'failed';

const Journal: React.FC<JournalProps> = ({ user }) => {
  const { t } = useTranslation(user.language);
  return <PageAppearanceEditor user={user} page="journal">
    <JournalView key={user.id} user={user} t={t} />
  </PageAppearanceEditor>;
};

const JournalView: React.FC<JournalProps & Pick<ReturnType<typeof useTranslation>, 't'>> = ({ user, t }) => {
  const lang = user.language || 'zh';
  const labels = saveLabels[lang as keyof typeof saveLabels] ?? saveLabels.en;
  const [entries, setEntries] = useState<JournalEntry[]>([]);
  const [searchReady, setSearchReady] = useState(false);
  const [selectedEntry, setSelectedEntry] = useState<JournalEntry | null>(null);
  const [content, setContent] = useState('');
  const [isMoodOpen, setIsMoodOpen] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const [formatOpen, setFormatOpen] = useState(false);
  const [hasSelectedText, setHasSelectedText] = useState(false);
  const [composing, setComposing] = useState(false);
  const toolbarId = useId();
  const sidebarId = useId();
  const [searchTerm, setSearchTerm] = useState('');
  const [activeMoodFilters, setActiveMoodFilters] = useState<Set<string>>(new Set());
  const [isEmojiOpen, setIsEmojiOpen] = useState(false);
  const [isLinkOpen, setIsLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkText, setLinkText] = useState('');
  const [savePhase, setSavePhase] = useState<SavePhase>('saved');
  const [copied, setCopied] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [textColor, setTextColor] = useState('#e2e8f0');
  const [highlightColor, setHighlightColor] = useState('#facc15');
  const [formatState, setFormatState] = useState({
    bold: false,
    italic: false,
    underline: false,
    strike: false,
    list: false,
    listOrdered: false,
    quote: false,
    code: false,
    codeBlock: false,
    align: 'left' as 'left' | 'center' | 'right' | 'justify' | null,
    block: 'p',
    fontSize: '3',
  });

  const editorRef = useRef<HTMLDivElement | null>(null);
  const formatToggleRef = useRef<HTMLButtonElement | null>(null);
  const selectionRef = useRef<Range | null>(null);
  const lastEntryIdRef = useRef<string | null>(null);
  const pendingDraft = useRef<JournalEntry | null>(null);
  const saveInFlight = useRef<Promise<void> | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  const analysisRequestRef = useRef(0);
  const selectionRequestRef = useRef(0);
  const newEntryPendingRef = useRef(false);
  const reportSaveError = useCallback((error: unknown) => {
    window.dispatchEvent(new CustomEvent('katanos:notify', {
      detail: { title: t('journal', lang), message: error instanceof Error ? error.message : t('error', lang), type: 'error' },
    }));
  }, [lang, t]);
  const cancelAnalysis = useCallback(() => {
    analysisRequestRef.current += 1;
  }, []);
  selectedIdRef.current = selectedEntry?.id || null;

  // Blur, autosave, manual save and navigation share one ordered writer.
  // A successful write acknowledges only the snapshot it actually persisted.
  const flushDraft = useCallback((): Promise<void> => {
    if (saveInFlight.current) return saveInFlight.current;
    if (!pendingDraft.current) return Promise.resolve();
    setSavePhase('saving');
    const drain = async () => {
      while (pendingDraft.current) {
        const draft = pendingDraft.current;
        const updated = { ...draft, content: normalizeJournalHtml(draft.content) };
        await db.journal.save(updated);
        if (pendingDraft.current !== draft) continue;
        pendingDraft.current = null;
        setEntries(rows => rows.map(row => row.id === updated.id ? updated : row));
        setSelectedEntry(row => row?.id === updated.id ? updated : row);
      }
    };
    const task = drain().then(() => {
      saveInFlight.current = null;
      if (pendingDraft.current) return flushDraft();
      setSavePhase('saved');
    }, error => {
      saveInFlight.current = null;
      setSavePhase('failed');
      throw error;
    });
    saveInFlight.current = task;
    return task;
  }, []);

  useEffect(() => {
    const unregister = registerPendingEdit(flushDraft);
    return () => {
      analysisRequestRef.current += 1;
      selectionRequestRef.current += 1;
      unregister();
      void flushDraft().catch(error => console.error('日记保存失败', error));
    };
  }, [flushDraft]);

  const prompts =
    getTranslationValue<string[]>('journalPrompts', lang) ||
    getTranslationValue<string[]>('journalPrompts', 'en') ||
    [];
  const moodOptions = useMemo(() => {
    const custom = (user.journalMoods || []).map((mood) => ({
      ...mood,
      isCustom: true,
    }));
    return [
      ...DEFAULT_MOODS.map((mood) => ({ ...mood, isCustom: false })),
      ...custom,
    ];
  }, [user.journalMoods]);
  const moodIdSet = useMemo(() => new Set(moodOptions.map((mood) => mood.id)), [moodOptions]);
  const resolveMoodLabel = (id: string) => {
    const custom = user.journalMoods?.find((mood) => mood.id === id);
    if (custom?.label) return custom.label;
    return moodIdSet.has(id) ? t(`mood_${id}`, lang) : t('mood_neutral', lang);
  };
  const resolveMoodEmoji = (id: string) => {
    const found = moodOptions.find((mood) => mood.id === id);
    const fallback = DEFAULT_MOODS.find((mood) => mood.id === 'neutral') || DEFAULT_MOODS[0];
    return found?.emoji || fallback?.emoji || '';
  };

  useEffect(() => {
    if (savePhase !== 'dirty' || composing) return;
    const timer = window.setTimeout(() => {
      void flushDraft().catch(reportSaveError);
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [content, savePhase, composing, flushDraft, reportSaveError]);

  useEffect(() => {
    const handleSelectionChange = () => {
      updateFormatState();
    };
    document.addEventListener('selectionchange', handleSelectionChange);
    return () => document.removeEventListener('selectionchange', handleSelectionChange);
  }, [formatOpen]);

  useLayoutEffect(() => {
    if (!selectedEntry || !editorRef.current) return;
    if (lastEntryIdRef.current === selectedEntry.id) return;
    editorRef.current.innerHTML = content;
    if (editorRef.current.parentElement) editorRef.current.parentElement.scrollTop = 0;
    lastEntryIdRef.current = selectedEntry.id;
    updateFormatState();
  }, [selectedEntry?.id, content]);

  useLayoutEffect(() => {
    const handleEscape = (event: Event) => {
      let handled = false;
      if (isLinkOpen) {
        setIsLinkOpen(false);
        handled = true;
      } else if (isEmojiOpen) {
        setIsEmojiOpen(false);
        handled = true;
      } else if (isMoodOpen) {
        setIsMoodOpen(false);
        handled = true;
      } else if (formatOpen) {
        setFormatOpen(false);
        if (!editorRef.current?.contains(document.activeElement)) formatToggleRef.current?.focus();
        handled = true;
      } else if (isFocused) {
        setIsFocused(false);
        handled = true;
      }
      if (handled) {
        const custom = event as CustomEvent<{ handled?: boolean }>;
        if (custom.detail) {
          custom.detail.handled = true;
        }
      }
    };
    window.addEventListener('katanos:escape', handleEscape);
    return () => window.removeEventListener('katanos:escape', handleEscape);
  }, [isLinkOpen, isEmojiOpen, isMoodOpen, formatOpen, isFocused]);

  const selectEntry = useCallback(async (entry: JournalEntry) => {
    if (selectedIdRef.current === entry.id) return;
    cancelAnalysis();
    const request = ++selectionRequestRef.current;
    try { await flushDraft(); }
    catch (error) { reportSaveError(error); return; }
    if (request !== selectionRequestRef.current) return;
    selectedIdRef.current = entry.id;
    setSelectedEntry(entry);
    setContent(normalizeJournalHtml(entry.content || ''));
    setSavePhase('saved');
    setCopied(false);
    setIsMoodOpen(false);
    setHasSelectedText(false);
    setComposing(false);
    selectionRef.current = null;
  }, [cancelAnalysis, flushDraft, reportSaveError]);

  // Listing is read-only. Legacy HTML and missing custom moods are adapted
  // for display only, never migrated by saving the whole history on mount.
  useEffect(() => {
    let active = true;
    const load = async () => {
      const rows = await db.journal.list(user.id);
      if (!active) return;
      const sorted = rows.filter(row => row.userId === user.id)
        .sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
      setEntries(sorted);
      // Returning to this module reconnects the effect. Keep the selected
      // saved entry unless it no longer exists.
      if (sorted.length && !sorted.some(row => row.id === selectedIdRef.current)) await selectEntry(sorted[0]);
      if (active) setSearchReady(true);
    };
    void load().catch(error => { if (active) reportSaveError(error); });
    return () => { active = false; };
  }, [user.id]);

  useRecordNavigation('journal', async target => {
    if (!target.recordId) return;
    const entry = entries.find(row=>row.id===target.recordId);
    if (!entry) throw new Error('该日记已不存在，请重新搜索。');
    setSearchTerm(''); setActiveMoodFilters(new Set());
    await selectEntry(entry);
    editorRef.current?.focus();
  }, searchReady);

  const handleNew = async () => {
    if (newEntryPendingRef.current) return;
    newEntryPendingRef.current = true;
    try {
      await flushDraft();
      const newEntry = await db.journal.add({
        userId: user.id,
        date: new Date().toISOString(),
        content: '',
        mood: 'neutral',
      });
      setEntries((prev) => [newEntry, ...prev]);
      await selectEntry(newEntry);
    } catch (error) { reportSaveError(error); }
    finally { newEntryPendingRef.current = false; }
  };

  const handleSave = () => { void flushDraft().catch(reportSaveError); };

  const copyDraft = async () => {
    try {
      const doc = journalDocument(content);
      doc.querySelectorAll('span[data-emoji]').forEach(node => node.replaceWith(node.getAttribute('data-emoji') || ''));
      doc.querySelectorAll('br,p,div,li,h1,h2,h3,h4,h5,h6,blockquote,pre').forEach(node => node.after('\n'));
      await navigator.clipboard.writeText(doc.body.textContent || '');
      setCopied(true);
    } catch {
      reportSaveError(new Error(labels.copyError));
    }
  };

  const handleMoodChange = (mood: string) => {
    if (!selectedEntry || deleting) return;
    cancelAnalysis();
    const updated = { ...selectedEntry, content, mood };
    pendingDraft.current = updated;
    setSelectedEntry(updated);
    setIsMoodOpen(false);
    handleSave();
  };

  const handleDelete = async (id: string) => {
    if (deleting) return;
    cancelAnalysis();
    setDeleting(true);
    try {
      await flushDraft();
      await db.journal.delete(id);
      setEntries(rows => rows.filter(row => row.id !== id));
      if (selectedIdRef.current === id) {
        selectionRequestRef.current += 1;
        selectedIdRef.current = null;
        setSelectedEntry(null);
        setIsFocused(false);
        setContent('');
        setSavePhase('saved');
      }
    } catch (error) { reportSaveError(error); }
    finally { setDeleting(false); }
  };

  const analysisVersion=analysisRequestRef.current;
  const handleAnalyze=useAIContext({
    id:user.id, key:'journal:'+selectedEntry?.id+':'+(deleting?'deleting':analysisVersion),
    label:selectedEntry?'日记 · 当前篇目':'日记',task:'journal',
    revision:content,missing:'请先选择一篇有内容的日记。',
    text:()=>selectedEntry?.userId===user.id&&!deleting?extractPlainText(content,true):'',
    onJournal:async result=>{
      if(!selectedEntry||selectedEntry.userId!==user.id||deleting||
        selectedIdRef.current!==selectedEntry.id||analysisRequestRef.current!==analysisVersion)throw Error('日记已变更');
      const updated={...selectedEntry,content,mood:result.mood,aiReflection:result.reflection};
      pendingDraft.current=updated;
      setSelectedEntry(updated);
      await flushDraft();
    }
  });

  const handleInspire = () => {
    if (!prompts.length) return;
    const random = prompts[Math.floor(Math.random() * prompts.length)];
    insertTextAtCaret(random);
  };

  const saveSelection = () => {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0 || !isSelectionInsideEditor()) return;
    selectionRef.current = selection.getRangeAt(0).cloneRange();
  };

  const restoreSelection = () => {
    const selection = window.getSelection();
    if (!selection || !selectionRef.current || !editorRef.current?.contains(selectionRef.current.commonAncestorContainer)) return;
    selection.removeAllRanges();
    selection.addRange(selectionRef.current);
  };

  const focusEditor = () => {
    editorRef.current?.focus();
  };

  const isSelectionInsideEditor = () => {
    const selection = window.getSelection();
    return !!selection?.rangeCount && !!editorRef.current?.contains(selection.getRangeAt(0).commonAncestorContainer);
  };

  const isSelectionInTag = (tagName: string) => {
    const selection = window.getSelection();
    if (!selection || !selection.anchorNode) return false;
    const node =
      selection.anchorNode.nodeType === Node.ELEMENT_NODE
        ? (selection.anchorNode as Element)
        : selection.anchorNode.parentElement;
    if (!node) return false;
    return !!node.closest(tagName.toLowerCase());
  };

  const unwrapClosestTag = (tagName: string) => {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) return;
    const range = selection.getRangeAt(0);
    const container =
      range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
        ? (range.commonAncestorContainer as Element)
        : range.commonAncestorContainer.parentElement;
    const target = container?.closest(tagName.toLowerCase());
    if (!target) return;
    const parent = target.parentNode;
    if (!parent) return;
    while (target.firstChild) {
      parent.insertBefore(target.firstChild, target);
    }
    parent.removeChild(target);
  };

  const updateFormatState = (toolbarVisible = formatOpen) => {
    const inside = isSelectionInsideEditor();
    const selected = inside && !window.getSelection()?.isCollapsed;
    setHasSelectedText(selected);
    // Ordinary typing can fire input, selectionchange and keyup for one character.
    // With both toolbars hidden there is no formatting to display.
    if (!inside || (!toolbarVisible && !selected)) return;
    let align: 'left' | 'center' | 'right' | 'justify' | null = null;
    if (document.queryCommandState('justifyCenter')) {
      align = 'center';
    } else if (document.queryCommandState('justifyRight')) {
      align = 'right';
    } else if (document.queryCommandState('justifyFull')) {
      align = 'justify';
    } else if (document.queryCommandState('justifyLeft')) {
      align = 'left';
    }
    const block = (document.queryCommandValue('formatBlock') || '').toString().toLowerCase();
    const fontSize = (document.queryCommandValue('fontSize') || '').toString();
    const next: typeof formatState = {
      bold: document.queryCommandState('bold'),
      italic: document.queryCommandState('italic'),
      underline: document.queryCommandState('underline'),
      strike: document.queryCommandState('strikeThrough'),
      list: document.queryCommandState('insertUnorderedList'),
      listOrdered: document.queryCommandState('insertOrderedList'),
      quote: isSelectionInTag('blockquote'),
      code: isSelectionInTag('code'),
      codeBlock: isSelectionInTag('pre'),
      align,
      block: block || 'p',
      fontSize: fontSize || '3',
    };
    setFormatState(previous =>
      (Object.keys(next) as (keyof typeof next)[]).every(key => previous[key] === next[key]) ? previous : next
    );
  };

  const syncContentFromEditor = () => {
    if (!editorRef.current) return;
    cancelAnalysis();
    if (!selectedEntry || deleting) return;
    const html = editorRef.current.innerHTML;
    pendingDraft.current = { ...selectedEntry, content: html };
    setContent(html);
    setCopied(false);
    setSavePhase(phase => phase === 'saving' || phase === 'failed' ? phase : 'dirty');
    updateFormatState();
  };

  const insertHtmlAtCaret = (html: string) => {
    focusEditor();
    restoreSelection();
    document.execCommand('insertHTML', false, html);
    syncContentFromEditor();
  };

  const insertTextAtCaret = (text: string) => {
    focusEditor();
    restoreSelection();
    document.execCommand('insertText', false, text);
    syncContentFromEditor();
  };

  const applyCommand = (command: string, value?: string) => {
    focusEditor();
    restoreSelection();
    if (!isSelectionInsideEditor()) return;
    if (
      [
        'bold',
        'italic',
        'underline',
        'strikeThrough',
        'fontName',
        'fontSize',
        'foreColor',
        'hiliteColor',
      ].includes(command)
    ) {
      document.execCommand('styleWithCSS', false, 'true');
    }
    document.execCommand(command, false, value);
    syncContentFromEditor();
  };

  const applyBlockFormat = (block: string) => {
    focusEditor();
    restoreSelection();
    if (!isSelectionInsideEditor()) return;
    const tag = block.toLowerCase();
    const value = tag === 'p' ? 'p' : `<${tag}>`;
    document.execCommand('formatBlock', false, value);
    syncContentFromEditor();
  };

  const applyAlign = (command: 'justifyLeft' | 'justifyCenter' | 'justifyRight' | 'justifyFull') => {
    applyCommand(command);
  };

  const toggleInlineCode = () => {
    focusEditor();
    restoreSelection();
    if (!isSelectionInsideEditor()) return;
    if (isSelectionInTag('code')) {
      unwrapClosestTag('code');
      syncContentFromEditor();
      return;
    }
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) return;
    const range = selection.getRangeAt(0);
    if (range.collapsed) {
      document.execCommand('insertHTML', false, '<code>&#8203;</code>');
    } else {
      const fragment = range.cloneContents();
      const wrapper = document.createElement('div');
      wrapper.appendChild(fragment);
      wrapper.querySelectorAll('code').forEach((node) => {
        node.replaceWith(document.createTextNode(node.textContent || ''));
      });
      document.execCommand('insertHTML', false, `<code>${wrapper.innerHTML}</code>`);
    }
    syncContentFromEditor();
  };

  const toggleCodeBlock = () => {
    focusEditor();
    restoreSelection();
    const isInCodeBlock = isSelectionInTag('pre');
    document.execCommand('formatBlock', false, isInCodeBlock ? 'p' : 'pre');
    syncContentFromEditor();
  };

  const clearFormatting = () => {
    focusEditor();
    restoreSelection();
    if (!isSelectionInsideEditor()) return;
    document.execCommand('removeFormat');
    document.execCommand('hiliteColor', false, 'transparent');
    document.execCommand('backColor', false, 'transparent');
    document.execCommand('foreColor', false, 'inherit');
    document.execCommand('formatBlock', false, 'p');
    syncContentFromEditor();
  };

  const toggleQuote = () => {
    focusEditor();
    restoreSelection();
    const isInQuote = isSelectionInTag('blockquote');
    document.execCommand('formatBlock', false, isInQuote ? 'p' : 'blockquote');
    syncContentFromEditor();
  };

  const handleToolbarMouseDown = (event: React.MouseEvent) => {
    const target = event.target as HTMLElement | null;
    const tagName = target?.tagName?.toLowerCase();
    if (tagName === 'select') {
      saveSelection();
      return;
    }
    if (tagName === 'input') {
      const input = target as HTMLInputElement;
      if (input.type === 'color') {
        saveSelection();
        return;
      }
    }
    event.preventDefault();
    saveSelection();
    focusEditor();
    restoreSelection();
  };

  const handleEmojiSelect = (emoji: string) => {
    insertHtmlAtCaret(`${createEmojiSpanHtml(emoji)}&#8203;`);
    // Don't close picker - let user close it manually
  };

  const handleLinkInsert = () => {
    const url = linkUrl.trim();
    if (!url) return;
    const label = linkText.trim() || url;
    insertHtmlAtCaret(
      `<a href="${sanitizePlainText(url)}" target="_blank" rel="noopener noreferrer">${sanitizePlainText(
        label
      )}</a>`
    );
    setLinkUrl('');
    setLinkText('');
    setIsLinkOpen(false);
  };

  const handleOpenLink = () => {
    saveSelection();
    const selectionText = selectionRef.current?.toString() || '';
    setLinkText(selectionText);
    setIsLinkOpen(true);
  };

  const handleOpenEmoji = () => {
    saveSelection();
    setIsEmojiOpen(true);
  };

  const handleEditorKeyUp = () => {
    saveSelection();
    updateFormatState();
  };

  const handleEditorMouseUp = () => {
    saveSelection();
    updateFormatState();
  };

  const handleEditorMouseDown = () => {
    saveSelection();
  };

  const previewCache = useRef(new WeakMap<JournalEntry, string>());
  const visibleEntries = useMemo(() => {
    const query = searchTerm.toLowerCase();
    return entries.flatMap(entry => {
      const mood = entry.mood && moodIdSet.has(entry.mood) ? entry.mood : 'neutral';
      if (activeMoodFilters.size && !activeMoodFilters.has(mood)) return [];
      let preview = previewCache.current.get(entry);
      if (preview === undefined) {
        preview = journalPreview(entry.content || '');
        previewCache.current.set(entry, preview);
      }
      if (query && !preview.toLowerCase().includes(query)) return [];
      return [{entry, preview}];
    });
  }, [entries, searchTerm, activeMoodFilters, moodIdSet]);
  const locale = ['zh', 'it', 'es', 'de', 'fr'].includes(lang) ? lang : 'en-US';
  const dateFormatter = useMemo(() => new Intl.DateTimeFormat(locale, {
    weekday: 'short', day: 'numeric', month: 'short',
  }), [locale]);
  const selectedDate = useMemo(() => selectedEntry && new Date(selectedEntry.date).toLocaleString(locale, {
    year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
  }), [selectedEntry?.date, locale]);
  const entryList = useMemo(() => visibleEntries.map(({entry, preview}) => {
    const timestamp = Date.parse(entry.date);
    const current = selectedEntry?.id === entry.id;
    return (
      <button
        key={entry.id}
        type="button"
        onClick={() => selectEntry(entry)}
        data-selected={current}
        aria-current={current || undefined}
        className="journal-entry-card w-full text-left transition-colors"
      >
        <span className="flex justify-between items-center mb-1 gap-2">
          <time className="text-sm font-bold" dateTime={entry.date}>
            {Number.isFinite(timestamp) ? dateFormatter.format(timestamp) : '—'}
          </time>
          {entry.mood && <EmojiGlyph emoji={resolveMoodEmoji(entry.mood)} size={17} />}
        </span>
        <span className="journal-entry-preview line-clamp-2" translate="no">
          {preview || t('journalPlaceholder', lang)}
        </span>
      </button>
    );
  }), [visibleEntries, selectedEntry?.id, selectEntry, dateFormatter, moodOptions, t, lang]);

  const { wordCount, emojiCount, hasContent } = useMemo(() => measureJournalContent(content, lang), [content, lang]);
  const showSelectionTools = !formatOpen && !composing && hasSelectedText;
  const normalizedBlock = formatState.block.replace(/[<>]/g, '');
  const blockValue = ['p', 'h1', 'h2', 'h3'].includes(normalizedBlock) ? normalizedBlock : 'p';
  const fontSizeValue = FONT_SIZE_OPTIONS.some((opt) => opt.value === formatState.fontSize)
    ? formatState.fontSize
    : '3';

  const toolbarButtonClass = (active: boolean) =>
    `p-2 rounded-lg transition-colors ${active
      ? 'bg-indigo-500/20 text-white ring-1 ring-indigo-400/40'
      : 'hover:bg-white/10 text-slate-300 hover:text-white'
    }`;

  return (
    <div data-focus={isFocused} className="journal-page min-h-0 md:h-full md:overflow-hidden flex flex-col md:flex-row">
      <div id={sidebarId} inert={isFocused} aria-hidden={isFocused || undefined} className="journal-sidebar flex flex-col">
        <div className="journal-heading flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display">{t('journalTitle', lang)}</h2>
          <button
            onClick={handleNew}
            disabled={!searchReady || deleting}
            className="journal-new flex items-center justify-center gap-1 text-sm font-semibold"
          >
            <Plus size={16} /> {t('newEntry', lang)}
          </button>
        </div>

        <div className="journal-filters flex flex-col gap-2">
          <div className="journal-search relative">
            <Search className="absolute left-3 top-2.5 text-slate-300" size={16} />
            <input
              type="search"
              aria-label={t('search', lang)}
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={t('search', lang)}
              className="w-full bg-slate-900/50 border border-white/10 rounded-lg pl-9 pr-3 py-2 text-sm text-white focus:border-indigo-500 outline-none transition-colors"
            />
          </div>
          <div className="journal-mood-filters flex flex-wrap gap-1">
            {moodOptions.map((mood) => {
              const isActive = activeMoodFilters.has(mood.id);
              return (
                <button
                  key={mood.id}
                  onClick={() => {
                    const next = new Set(activeMoodFilters);
                    if (next.has(mood.id)) next.delete(mood.id);
                    else next.add(mood.id);
                    setActiveMoodFilters(next);
                  }}
                  className={`flex-1 py-1.5 rounded-lg text-lg transition-all border ${isActive
                    ? 'bg-white/10 border-indigo-500/50 shadow-inner'
                    : 'border-transparent hover:bg-white/5 opacity-60 hover:opacity-100'
                    }`}
                  title={resolveMoodLabel(mood.id)}
                  aria-label={resolveMoodLabel(mood.id)}
                  aria-pressed={isActive}
                >
                  <EmojiGlyph emoji={mood.emoji} size={18} />
                </button>
              );
            })}
            <button
              aria-label={t('clearFilters', lang)} onClick={() => { setSearchTerm(''); setActiveMoodFilters(new Set()); }}
              className={`px-2 rounded-lg text-xs font-bold text-slate-300 hover:text-white transition-colors ${!visibleEntries.length || activeMoodFilters.size === 0 ? 'invisible' : ''
                }`}
            >
              <X size={14} />
            </button>
          </div>
        </div>

        <div className="journal-entries flex-1 min-h-0 overflow-y-auto custom-scrollbar">
          {entryList}
          {searchReady && visibleEntries.length === 0 && (
            <div className="text-center text-slate-300 text-sm py-2 md:py-10">
              {searchTerm || activeMoodFilters.size ? <>
                <p>{t('noResults', lang)}</p>
                <button className="hk-clear-filter" onClick={() => { setSearchTerm(''); setActiveMoodFilters(new Set()); }}>{t('clearFilters', lang)}</button>
              </> : t('noEntries', lang)}
            </div>
          )}
        </div>

        <div className="journal-list-count">
          {entries.length}{' '}
          {entries.length === 1 ? t('journalEntriesSingle', lang) : t('journalEntriesPlural', lang)}
        </div>
      </div>

      <div className="journal-paper flex-1 flex flex-col relative overflow-hidden">
        <div className="journal-document relative z-10 flex flex-col min-h-0 h-full">
          {selectedEntry ? (
            <>
              <div className="journal-header">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="journal-meta flex flex-wrap items-center gap-3 min-w-0">
                    <time className="journal-date flex items-center gap-2" dateTime={selectedEntry.date}>
                      <CalIcon size={16} /> {selectedDate}
                    </time>
                    <div className="journal-mood-control" onPointerDownCapture={() => { if (!isMoodOpen) saveSelection(); }}>
                      <FinanceFilterMenu
                        label={t('selectMood', lang)}
                        value={selectedEntry.mood && moodIdSet.has(selectedEntry.mood) ? selectedEntry.mood : 'neutral'}
                        options={moodOptions.map(mood => ({
                          value: mood.id,
                          label: resolveMoodLabel(mood.id),
                          icon: <EmojiGlyph emoji={mood.emoji} size={18} />,
                        }))}
                        expanded={isMoodOpen}
                        onExpandedChange={open => {
                          if (open) saveSelection();
                          setIsMoodOpen(open);
                        }}
                        onChange={mood => {
                          void handleMoodChange(mood);
                          // 先让共享菜单完成焦点归还，再恢复原文选区。
                          queueMicrotask(restoreSelection);
                        }}
                        buttonClassName="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 transition-colors border border-white/5 text-xs font-bold text-slate-300"
                      />
                    </div>
                  </div>

                  <div className="journal-actions flex flex-wrap gap-1 items-center">
                    <button
                      type="button"
                      onClick={() => setIsFocused(value => !value)}
                      aria-controls={sidebarId}
                      aria-expanded={!isFocused}
                      className="journal-focus-toggle flex items-center gap-2 px-3 py-2 rounded-lg text-sm text-slate-300 hover:text-white bg-white/5 hover:bg-white/10 transition-colors"
                    >
                      {isFocused ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
                      {lang === 'zh' ? (isFocused ? '退出专注' : '专注写作') : lang === 'it' ? (isFocused ? 'Esci dalla concentrazione' : 'Scrittura concentrata') : (isFocused ? 'Exit focus' : 'Focus writing')}
                    </button>
                    <button
                      onClick={handleInspire}
                      className="journal-secondary-action p-2 hover:bg-yellow-500/20 rounded-lg text-slate-300 hover:text-yellow-400 transition-colors"
                      title={t('journalInspire', lang)}
                    >
                      <Lightbulb size={18} />
                    </button>
                    <button
                      onMouseDown={event => event.preventDefault()}
                      onClick={handleSave}
                      disabled={deleting || savePhase === 'saving'}
                      className="p-2 hover:bg-white/10 rounded-lg text-slate-300 hover:text-white transition-colors"
                      title={t('save', lang)}
                    >
                      <Save size={18} />
                    </button>
                    <button
                      disabled={deleting}
                      onClick={() => handleDelete(selectedEntry.id)}
                      className="journal-secondary-action p-2 hover:bg-red-500/20 rounded-lg text-slate-300 hover:text-red-400 transition-colors"
                      title={t('delete', lang)}
                    >
                      <Trash2 size={18} />
                    </button>
                    <button
                      type="button"
                      ref={formatToggleRef}
                      className="journal-format-toggle flex items-center gap-2 px-3 py-2 rounded-lg text-sm text-slate-300 hover:text-white bg-white/5 hover:bg-white/10 transition-colors"
                      aria-expanded={formatOpen}
                      aria-controls={toolbarId}
                      onMouseDown={event => { saveSelection(); event.preventDefault(); }}
                      onClick={() => {
                        saveSelection();
                        if (!formatOpen) updateFormatState(true);
                        setFormatOpen(open => !open);
                      }}
                    >
                      <Type size={16} /> {t('journalFormatting', lang)}
                    </button>
                    <span className="studio-edit-slot" />
                  </div>
                </div>
              </div>
              <div className="journal-writing flex-1 min-h-0 flex flex-col">
                <div className="journal-scroll flex-1 min-h-0 overflow-y-auto overflow-x-hidden custom-scrollbar">
                  <div id={toolbarId} role="group" aria-label={t('journalFormatting', lang)} hidden={!formatOpen} className="sticky top-0 z-20 px-2 pb-1 pt-0.5 journal-toolbar-shell">
                    {formatOpen && <div className="flex flex-wrap items-center gap-2 p-2">
                      <div className="flex items-center gap-2 bg-white/5 rounded-xl p-1">
                        <button
                          onClick={() => applyCommand('bold')}
                          onMouseDown={handleToolbarMouseDown}
                          className={toolbarButtonClass(formatState.bold)}
                          title={t('journalToolbarBold', lang)}
                        >
                          <Bold size={16} />
                        </button>
                        <button
                          onClick={() => applyCommand('italic')}
                          onMouseDown={handleToolbarMouseDown}
                          className={toolbarButtonClass(formatState.italic)}
                          title={t('journalToolbarItalic', lang)}
                        >
                          <Italic size={16} />
                        </button>
                        <button
                          onClick={() => applyCommand('underline')}
                          onMouseDown={handleToolbarMouseDown}
                          className={toolbarButtonClass(formatState.underline)}
                          title={t('journalToolbarUnderline', lang)}
                        >
                          <Underline size={16} />
                        </button>
                        <button
                          onClick={() => applyCommand('strikeThrough')}
                          onMouseDown={handleToolbarMouseDown}
                          className={toolbarButtonClass(formatState.strike)}
                          title={t('journalToolbarStrike', lang)}
                        >
                          <Strikethrough size={16} />
                        </button>
                        <button
                          onClick={toggleInlineCode}
                          onMouseDown={handleToolbarMouseDown}
                          className={toolbarButtonClass(formatState.code)}
                          title={t('journalToolbarInlineCode', lang)}
                        >
                          <Code size={16} />
                        </button>
                        <button
                          onClick={clearFormatting}
                          onMouseDown={handleToolbarMouseDown}
                          className={toolbarButtonClass(false)}
                          title={t('journalToolbarClear', lang)}
                        >
                          <Eraser size={16} />
                        </button>
                      </div>
                      <div className="h-6 w-px bg-white/10"></div>
                      <div className="flex items-center gap-2 bg-white/5 rounded-xl p-1">
                        <button
                          onClick={() => applyCommand('insertUnorderedList')}
                          onMouseDown={handleToolbarMouseDown}
                          className={toolbarButtonClass(formatState.list)}
                          title={t('journalToolbarList', lang)}
                        >
                          <List size={16} />
                        </button>
                        <button
                          onClick={() => applyCommand('insertOrderedList')}
                          onMouseDown={handleToolbarMouseDown}
                          className={toolbarButtonClass(formatState.listOrdered)}
                          title={t('journalToolbarListOrdered', lang)}
                        >
                          <ListOrdered size={16} />
                        </button>
                        <button
                          onClick={toggleQuote}
                          onMouseDown={handleToolbarMouseDown}
                          className={toolbarButtonClass(formatState.quote)}
                          title={t('journalToolbarQuote', lang)}
                        >
                          <Quote size={16} />
                        </button>
                        <button
                          onClick={toggleCodeBlock}
                          onMouseDown={handleToolbarMouseDown}
                          className={toolbarButtonClass(formatState.codeBlock)}
                          title={t('journalToolbarCodeBlock', lang)}
                        >
                          <Code size={16} />
                        </button>
                      </div>
                      <div className="h-6 w-px bg-white/10"></div>
                      <div className="flex items-center gap-2 bg-white/5 rounded-xl p-1">
                        <button
                          onClick={() => applyAlign('justifyLeft')}
                          onMouseDown={handleToolbarMouseDown}
                          className={toolbarButtonClass(formatState.align === 'left')}
                          title={t('journalToolbarAlignLeft', lang)}
                        >
                          <AlignLeft size={16} />
                        </button>
                        <button
                          onClick={() => applyAlign('justifyCenter')}
                          onMouseDown={handleToolbarMouseDown}
                          className={toolbarButtonClass(formatState.align === 'center')}
                          title={t('journalToolbarAlignCenter', lang)}
                        >
                          <AlignCenter size={16} />
                        </button>
                        <button
                          onClick={() => applyAlign('justifyRight')}
                          onMouseDown={handleToolbarMouseDown}
                          className={toolbarButtonClass(formatState.align === 'right')}
                          title={t('journalToolbarAlignRight', lang)}
                        >
                          <AlignRight size={16} />
                        </button>
                        <button
                          onClick={() => applyAlign('justifyFull')}
                          onMouseDown={handleToolbarMouseDown}
                          className={toolbarButtonClass(formatState.align === 'justify')}
                          title={t('journalToolbarAlignJustify', lang)}
                        >
                          <AlignJustify size={16} />
                        </button>
                      </div>
                      <div className="h-6 w-px bg-white/10"></div>
                      <div className="flex items-center gap-2 bg-white/5 rounded-xl p-1">
                        <ColorPicker
                          value={textColor}
                          onChange={(color) => {
                            setTextColor(color);
                            applyCommand('foreColor', color);
                          }}
                          icon={<Palette size={16} />}
                          label={t('journalToolbarTextColor', lang)}
                          onOpen={saveSelection}
                          showInput
                          buttonClassName={toolbarButtonClass(false)}
                        />
                        <ColorPicker
                          value={highlightColor}
                          onChange={(color) => {
                            setHighlightColor(color);
                            applyCommand('hiliteColor', color);
                          }}
                          icon={<Highlighter size={16} />}
                          label={t('journalToolbarHighlight', lang)}
                          onOpen={saveSelection}
                          showInput
                          showClear
                          onClear={() => applyCommand('hiliteColor', 'transparent')}
                          clearLabel={t('journalToolbarHighlightClear', lang)}
                          buttonClassName={toolbarButtonClass(false)}
                        />
                      </div>
                      <div className="h-6 w-px bg-white/10"></div>
                      <div className="flex items-center gap-2 bg-white/5 rounded-xl p-1">
                        <button
                          onClick={() => applyBlockFormat('p')}
                          onMouseDown={handleToolbarMouseDown}
                          className={toolbarButtonClass(blockValue === 'p')}
                          title={t('journalToolbarHeadingNormal', lang)}
                        >
                          N
                        </button>
                        <button
                          onClick={() => applyBlockFormat('h1')}
                          onMouseDown={handleToolbarMouseDown}
                          className={toolbarButtonClass(blockValue === 'h1')}
                          title={t('journalToolbarHeading1', lang)}
                        >
                          <Heading1 size={16} />
                        </button>
                        <button
                          onClick={() => applyBlockFormat('h2')}
                          onMouseDown={handleToolbarMouseDown}
                          className={toolbarButtonClass(blockValue === 'h2')}
                          title={t('journalToolbarHeading2', lang)}
                        >
                          <Heading2 size={16} />
                        </button>
                        <button
                          onClick={() => applyBlockFormat('h3')}
                          onMouseDown={handleToolbarMouseDown}
                          className={toolbarButtonClass(blockValue === 'h3')}
                          title={t('journalToolbarHeading3', lang)}
                        >
                          <Heading3 size={16} />
                        </button>
                      </div>
                      <div className="flex items-center gap-2">
                        <SettingsSelect
                          value={fontSizeValue}
                          onChange={(e) => applyCommand('fontSize', e.target.value)}
                          onMouseDown={handleToolbarMouseDown}
                          onFocus={saveSelection}
                          className="bg-slate-900/60 border border-white/10 rounded-lg text-xs text-white px-2 py-1.5"
                          title={t('journalToolbarFontSize', lang)}
                        >
                          {FONT_SIZE_OPTIONS.map((size) => (
                            <option key={size.id} value={size.value}>
                              {size.label}
                            </option>
                          ))}
                        </SettingsSelect>
                        <Type size={16} className="text-slate-400" />
                        <SettingsSelect
                          onChange={(e) => applyCommand('fontName', e.target.value)}
                          onMouseDown={handleToolbarMouseDown}
                          onFocus={saveSelection}
                          className="bg-slate-900/60 border border-white/10 rounded-lg text-xs text-white px-2 py-1.5"
                          defaultValue={FONT_OPTIONS[0].value}
                          title={t('journalToolbarFont', lang)}
                        >
                          {FONT_OPTIONS.map((font) => (
                            <option key={font.id} value={font.value}>
                              {font.label}
                            </option>
                          ))}
                        </SettingsSelect>
                      </div>
                      <div className="h-6 w-px bg-white/10"></div>
                      <div className="flex items-center gap-2 bg-white/5 rounded-xl p-1">
                        <button
                          onClick={handleOpenLink}
                          onMouseDown={handleToolbarMouseDown}
                          className={toolbarButtonClass(false)}
                          title={t('journalToolbarLink', lang)}
                        >
                          <Link2 size={16} />
                        </button>
                        <button
                          onClick={handleOpenEmoji}
                          onMouseDown={handleToolbarMouseDown}
                          className={toolbarButtonClass(false)}
                          title={t('journalToolbarEmoji', lang)}
                        >
                          <SmilePlus size={16} />
                        </button>
                      </div>
                    </div>}
                  </div>

                  <div
                    ref={editorRef}
                    className="journal-editor bg-transparent"
                    contentEditable={!deleting}
                    role="textbox"
                    aria-label={t('journalTitle', lang)}
                    aria-multiline="true"
                    suppressContentEditableWarning
                    data-placeholder={t('journalPlaceholder', lang)}
                    onInput={syncContentFromEditor}
                    onBlur={() => { saveSelection(); if (savePhase !== 'failed' && !deleting) handleSave(); }}
                    onCompositionStart={() => setComposing(true)}
                    onCompositionEnd={() => setComposing(false)}
                    onKeyDown={event => { if (event.nativeEvent.isComposing && event.key === 'Escape') event.stopPropagation(); }}
                    onKeyUp={handleEditorKeyUp}
                    onMouseDown={handleEditorMouseDown}
                    onMouseUp={handleEditorMouseUp}
                    onFocus={() => updateFormatState()}
                  />
                </div>
              </div>

              <div className="journal-footer">
                <div className="journal-save flex flex-wrap items-center gap-2">
                  <span role="status" aria-live="polite" data-save-state={savePhase}>
                    {savePhase === 'saved' && <Check size={15} aria-hidden />}
                    {savePhase === 'saving' && <LoaderCircle size={15} aria-hidden className="motion-safe:animate-spin" />}
                    {savePhase === 'dirty' ? t('journalUnsavedLabel', lang)
                      : savePhase === 'saved' ? t('journalSavedLabel', lang) : labels[savePhase]}
                  </span>
                  {savePhase === 'failed' && <>
                    <button type="button" onClick={handleSave}><RefreshCw size={14} /> {labels.retry}</button>
                    <button type="button" onClick={copyDraft}>{copied ? <Check size={14} /> : <Copy size={14} />} {copied ? labels.copied : labels.copy}</button>
                  </>}
                </div>
                <div className="journal-count-slot">
                  <div className="flex items-center justify-center gap-2 text-xs text-slate-300 bg-white/5 px-3 py-1 rounded-full" style={{visibility: showSelectionTools ? 'hidden' : undefined}}>
                    <span>{t('journalWordsLabel', lang)}: {wordCount}</span>
                    <span className="opacity-50">|</span>
                    <span>{t('journalEmojiLabel', lang)}: {emojiCount}</span>
                  </div>
                  {showSelectionTools && (
                    <div className="journal-selection-tools" role="group" aria-label={t('journalFormatting', lang)}>
                      <button type="button" title={t('journalToolbarBold', lang)} aria-pressed={formatState.bold} onMouseDown={handleToolbarMouseDown} onClick={() => applyCommand('bold')}><Bold size={15} /></button>
                      <button type="button" title={t('journalToolbarQuote', lang)} aria-pressed={formatState.quote} onMouseDown={handleToolbarMouseDown} onClick={toggleQuote}><Quote size={15} /></button>
                      <button type="button" title={t('journalToolbarLink', lang)} onMouseDown={handleToolbarMouseDown} onClick={handleOpenLink}><Link2 size={15} /></button>
                    </div>
                  )}
                </div>
                {selectedEntry.aiReflection ? (
                  <div className="journal-reflection relative custom-scrollbar">
                    <Sparkles
                      className="absolute top-2 left-1 text-indigo-400 p-1"
                      size={24}
                    />
                    <div className="flex justify-between items-start mb-1">
                      <p className="text-xs text-indigo-400 font-bold uppercase tracking-wider">
                        {t('aiReflection', lang)}
                      </p>

                    </div>
                    <p className="text-sm text-slate-200 italic leading-relaxed">"{selectedEntry.aiReflection}"</p>
                  </div>
                ) : (
                  <div className="flex justify-end">
                    <button
                      onClick={handleAnalyze}
                      disabled={!hasContent || deleting}
                      className="journal-reflect-action flex items-center gap-2 text-sm font-semibold disabled:opacity-50"
                    >
                      <Sparkles size={16} /> {t('reflectAi', lang)}
                    </button>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="journal-empty flex flex-col items-center justify-center h-full text-slate-300 opacity-50">
              <BookOpen size={64} strokeWidth={1} />
              <p className="mt-4">{t('journalPlaceholder', lang)}</p>
            </div>
          )}
        </div>
      </div>

      {isEmojiOpen && (
        <EmojiPicker
          title={t('journalEmojiTitle', lang)}
          searchPlaceholder={t('emojiSearchPlaceholder', lang)}
          emptyLabel={t('emojiSearchEmpty', lang)}
          recentEmptyLabel={t('emojiPickerRecentEmpty', lang)}
          tabAllLabel={t('emojiPickerTabAll', lang)}
          tabRecentLabel={t('emojiPickerTabRecent', lang)}
          onSelect={handleEmojiSelect}
          onClose={() => setIsEmojiOpen(false)}
        />
      )}

      <ModalPortal>{isLinkOpen && <>
          <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 backdrop-blur-md p-4 animate-fade-in">
            <div className="w-full max-w-md bg-slate-900/95 border border-white/10 rounded-2xl shadow-2xl p-6">
              <h3 className="text-lg font-bold text-white mb-4">
                {t('journalInsertLinkTitle', lang)}
              </h3>
              <div className="space-y-3">
                <input
                  value={linkText}
                  onChange={(e) => setLinkText(e.target.value)}
                  placeholder={t('journalInsertLinkLabel', lang)}
                  className="w-full bg-slate-900/50 border border-white/10 rounded-lg px-3 py-2 text-sm text-white outline-none focus:border-indigo-500"
                />
                <input
                  value={linkUrl}
                  onChange={(e) => setLinkUrl(e.target.value)}
                  placeholder={t('journalInsertLinkUrl', lang)}
                  className="w-full bg-slate-900/50 border border-white/10 rounded-lg px-3 py-2 text-sm text-white outline-none focus:border-indigo-500"
                />
              </div>
              <div className="flex justify-end gap-2 mt-5">
                <button
                  onClick={() => setIsLinkOpen(false)}
                  className="px-4 py-2 text-sm text-slate-300 hover:text-white"
                >
                  {t('cancel', lang)}
                </button>
                <button
                  onClick={handleLinkInsert}
                  className="journal-mood-selected px-4 py-2 text-sm bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg"
                >
                  {t('journalInsertAction', lang)}
                </button>
              </div>
            </div>
          </div>
        </>}</ModalPortal>
    </div>
  );
};

export default Journal;
