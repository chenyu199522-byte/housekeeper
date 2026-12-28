/*! Modified by YU for Housekeeper. Based on KatanOS by Kevin Ricchiuto (Apache-2.0). */
import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import {useAIContext} from '../services/aiContext';
import PageAppearanceEditor from '../components/appearance/PageAppearanceEditor';
import { User, TodoItem, Checklist, ChecklistItem } from '../types';
import { db } from '../services/db';
import { getCurrentUserSettings } from '../services/currentUser';
import { registerPendingEdit } from '../services/pendingEdits';
import { focusSearchRecord, useRecordNavigation } from '../services/useRecordNavigation';
import type { NavigationRequest } from '../services/navigation';
import { useTranslation } from '../services/useTranslation';
import { X, Check, Trash2, LayoutGrid, Edit2, Plus, ListChecks, StickyNote, Bell, Undo2 } from 'lucide-react';
import { arrangeNotes, noteCanvas } from '../services/notePlacement';
import { applyTodoUndo, arrangedNotes, deletedNotes, type TodoUndo } from '../services/todoUndo';
import BoardCountdowns from '../components/BoardCountdowns';
import type { ReminderBoardSettings } from '../types';
import ReminderHome from '../components/ReminderHome';
import './todo.css';
import { v4 as uuidv4 } from 'uuid';

interface TodoProps {
    user: User;
}

type TabType = 'reminders' | 'board' | 'checklist';
type ChecklistEdit = { checklistId: string; itemId?: string; text: string; originalText: string };
type UndoNotice = { id: number; label: string; patch: TodoUndo };
type NoteDrag = {
    id: string; pointerId: number; node: HTMLDivElement;
    startX: number; startY: number; originX: number; originY: number;
    x: number; y: number; scaleX: number; scaleY: number;
    viewportWidth: number; viewportHeight: number;
    maxX: number; maxY: number; started: boolean;
    transform: string; opacity: string; willChange: string;
};

const COLORS = {
    yellow: 'bg-[#fde68a] text-[#78350f]',
    blue: 'bg-[#bfdbfe] text-[#1e3a8a]',
    green: 'bg-[#bbf7d0] text-[#14532d]',
    pink: 'bg-[#fbcfe8] text-[#831843]',
    purple: 'bg-[#ddd6fe] text-[#4c1d95]',
};

const NOTE_COLOR_NAMES = { yellow: '黄色', blue: '蓝色', green: '绿色', pink: '粉色', purple: '紫色' };

// Scrollbar colors matching each post-it
const SCROLL_COLORS: Record<keyof typeof COLORS, string> = {
    yellow: '#d97706',
    blue: '#2563eb',
    green: '#059669',
    pink: '#db2777',
    purple: '#7c3aed',
};

const emptyBoard: ReminderBoardSettings = Object.freeze({});

const Todo: React.FC<TodoProps> = ({ user }) => {
    const { t } = useTranslation();
    const [activeTab, setActiveTab] = useState<TabType>('board');
    const [reminderId, setReminderId] = useState<string>();
    const [boardAction, setBoardAction] = useState<NavigationRequest | null>(null);
    useEffect(() => {
        if (activeTab !== 'board' || !boardAction) return;
        if (boardAction.action === 'newTodo') {
            document.getElementById('todo-quick-input')?.focus();
        } else {
            const id=boardAction.countdownId ? 'board-countdown-entry-'+boardAction.countdownId : 'board-countdown-add';
            const button=document.getElementById(id);
            if (button) {
                button.focus({preventScroll:true});
                button.click();
            } else {
                window.dispatchEvent(new CustomEvent('katanos:notify',{detail:{title:'无法打开倒计时',message:'这条倒计时已删除。',type:'info'}}));
            }
        }
        setBoardAction(null);
    }, [activeTab, boardAction]);

    const readBoard = () => {
        const current = getCurrentUserSettings();
        return (current?.id === user.id ? current.reminderBoard : user.reminderBoard) ?? emptyBoard;
    };
    const [boardSettings, setBoardSettings] = useState<ReminderBoardSettings>(readBoard);
    useEffect(() => { setBoardSettings(readBoard()); }, [user.id, user.reminderBoard]);
    const fontSize = boardSettings.fontSize ?? 20;
    const noteSize = boardSettings.noteSize ?? 256;
    const saveBoard = (change: (settings: ReminderBoardSettings) => Partial<ReminderBoardSettings>) =>
        persist(async () => {
            const updated = await db.profile.updateSettings(user.id, profile => ({
                reminderBoard: { ...profile.reminderBoard, ...change(profile.reminderBoard ?? {}) },
            }));
            setBoardSettings(updated.reminderBoard ?? {});
        });

    // Board state
    const [todos, setTodos] = useState<TodoItem[]>([]);
    const [newText, setNewText] = useState('');
    const [editingId, setEditingId] = useState<string | null>(null);
    const [editText, setEditText] = useState('');
    const [frontNoteId, setFrontNoteId] = useState<string | null>(null);
    const frontNote = useRef(frontNoteId);
    frontNote.current = frontNoteId;
    const containerRef = useRef<HTMLDivElement>(null);
    const [containerSize, setContainerSize] = useState({ width: 1200, height: 800 });
    const drag = useRef<NoteDrag | null>(null);
    const dragFrame = useRef(0);
    const pendingMoves = useRef(new Map<string, NoteDrag>());
    const suppressDragClick = useRef<string | null>(null);
    // Fit saved positions to a smaller display without modifying any note.
    const [canvasWidth, setCanvasWidth] = useState(0);
    const [showPositions, setShowPositions] = useState(false);
    const extent = noteCanvas(todos, noteSize);
    const needsFit = canvasWidth > 0 && (canvasWidth < 480 || extent.minWidth > canvasWidth);
    const isCompact = needsFit && !showPositions;

    // Checklist state
    const [checklists, setChecklists] = useState<Checklist[]>([]);
    const focusedNote=todos.find(t=>t.userId===user.id&&t.id===frontNoteId);
    useAIContext({
        id:user.id,key:activeTab+':'+(focusedNote?.id||''),revision:focusedNote?.text,
        label:activeTab==='board'?(focusedNote?'看板 · 当前便签':'看板'):activeTab==='checklist'?'清单':'提醒事项',
        optional:activeTab==='reminders'?undefined:activeTab==='checklist'?{
            label:'附上清单完成进度',read:()=>{
                const items=checklists.filter(c=>c.userId===user.id).flatMap(c=>c.items);
                return '清单共 '+items.length+' 项，完成 '+items.filter(i=>i.isChecked).length+' 项';
            }
        }:focusedNote?{label:'附上当前便签已保存的正文',read:()=>focusedNote.text}:{
            label:'附上看板完成进度',read:()=>{
                const own=todos.filter(t=>t.userId===user.id);
                return '便签 '+own.length+' 条，完成 '+own.filter(t=>t.isCompleted).length+' 条';
            }
        }
    });
    const [newChecklistTitle, setNewChecklistTitle] = useState('');
    const [newItemTexts, setNewItemTexts] = useState<Record<string, string>>({});
    const [checklistEdit, setChecklistEdit] = useState<ChecklistEdit | null>(null);
    const currentChecklistEdit = useRef(checklistEdit);
    currentChecklistEdit.current = checklistEdit;
    const saveCurrentChecklistEdit = useRef<() => Promise<boolean>>(async () => true);
    const checklistSaveInFlight = useRef<Promise<boolean> | null>(null);
    const checklistEditRequest = useRef(0);
    const [undoNotice, setUndoNotice] = useState<UndoNotice | null>(null);
    const [undoBusy, setUndoBusy] = useState(false);
    const undoInFlight = useRef(false);
    const undoSequence = useRef(0);
    useEffect(() => {
        if (!undoNotice || undoBusy) return;
        const timer = window.setTimeout(() => setUndoNotice(current => current?.id === undoNotice.id ? null : current), 15000);
        return () => window.clearTimeout(timer);
    }, [undoNotice, undoBusy]);

    const lang = user.language || 'zh';
    const writes = useRef<Promise<unknown>>(Promise.resolve());
    const pendingWrites = useRef(new Set<Promise<unknown>>());
    const currentEdit = useRef({id:editingId,text:editText});
    const saveCurrentEdit = useRef<() => Promise<boolean>>(async () => true);
    const noteSaveInFlight = useRef<Promise<boolean> | null>(null);
    const noteEditRequest = useRef(0);
    currentEdit.current = {id:editingId,text:editText};
    useEffect(() => registerPendingEdit(async () => {
        let failed = false;
        let failure: unknown;
        // A queued operation may not have reached the global storage queue yet.
        // Keep draining if the user edits again while navigation is waiting.
        while (pendingWrites.current.size || currentEdit.current.id || currentChecklistEdit.current) {
            const results = await Promise.allSettled([...pendingWrites.current]);
            for (const result of results) {
                if (result.status === 'rejected' && !failed) {
                    failed = true;
                    failure = result.reason;
                }
            }
            if (failed) throw failure;
            // A blur failure leaves the editor open after its promise has settled.
            // Retry that retained draft before navigation, and keep draining if
            // the user changes it again while the write is in flight.
            if (currentEdit.current.id && !await saveCurrentEdit.current()) {
                throw new Error('便签内容尚未保存，请重试。');
            }
            if (currentChecklistEdit.current && !await saveCurrentChecklistEdit.current()) {
                throw new Error('清单内容尚未保存，请重试。');
            }
        }
        if (failed) throw failure;
    }), []);
    const persist = async (write: () => Promise<unknown>) => {
        const task = writes.current.then(write);
        writes.current = task.catch(() => {});
        pendingWrites.current.add(task);
        try { await task; return true; }
        catch {
            window.dispatchEvent(new CustomEvent('katanos:notify', {detail:{
                title:t('error', lang), message:'保存失败，请重试。当前内容已保留。', type:'error'
            }}));
            return false;
        } finally {
            // A completed failure is already surfaced in-page; it must not leave
            // a permanent navigation lock after the user has handled the error.
            pendingWrites.current.delete(task);
        }
    };

    const restoreNote = (move: NoteDrag) => {
        move.node.style.transform = move.transform;
        move.node.style.opacity = move.opacity;
        move.node.style.zIndex = currentEdit.current.id === move.id ? '100' : frontNote.current === move.id ? '20' : '10';
        move.node.style.willChange = move.willChange;
        delete move.node.dataset.dragging;
        delete move.node.dataset.pendingMove;
    };
    const cancelDrag = () => {
        cancelAnimationFrame(dragFrame.current);
        dragFrame.current = 0;
        const current = drag.current;
        drag.current = null;
        if (!current) return;
        if (current.started) suppressDragClick.current = current.id;
        restoreNote(current);
        if (current.node.hasPointerCapture(current.pointerId)) current.node.releasePointerCapture(current.pointerId);
    };
    useEffect(() => {
        const cancelOnEscape = (event: KeyboardEvent) => {
            if (event.key !== 'Escape' || event.isComposing || !drag.current) return;
            event.preventDefault();
            event.stopPropagation();
            cancelDrag();
        };
        const cancelWhenHidden = () => { if (document.hidden) cancelDrag(); };
        window.addEventListener('keydown', cancelOnEscape, true);
        window.addEventListener('blur', cancelDrag);
        window.addEventListener('resize', cancelDrag);
        window.addEventListener('scroll', cancelDrag, true);
        document.addEventListener('visibilitychange', cancelWhenHidden);
        return () => {
            window.removeEventListener('keydown', cancelOnEscape, true);
            window.removeEventListener('blur', cancelDrag);
            window.removeEventListener('resize', cancelDrag);
            window.removeEventListener('scroll', cancelDrag, true);
            document.removeEventListener('visibilitychange', cancelWhenHidden);
            cancelDrag();
            pendingMoves.current.forEach(restoreNote);
            pendingMoves.current.clear();
        };
    }, []);
    // The preview stays at the drop point until persistence succeeds. Remove its
    // transform only after React has committed the saved left/top, avoiding a flash.
    useLayoutEffect(() => {
        for (const [id, move] of pendingMoves.current) {
            const saved = todos.find(todo => todo.id === id);
            if (!saved || (saved.x === move.x && saved.y === move.y)) {
                restoreNote(move);
                pendingMoves.current.delete(id);
            }
        }
    }, [todos]);

    useEffect(() => {
        loadTodos();
        loadChecklists();
    }, [user]);

    // Handle window resize
    useEffect(() => {
        const updateContainerSize = () => {
            if (containerRef.current) {
                const available = containerRef.current.parentElement?.clientWidth;
                if (available) setCanvasWidth(available);
                const width = containerRef.current.clientWidth, height = containerRef.current.clientHeight;
                setContainerSize(previous => previous.width === width && previous.height === height ? previous : { width, height });
            }
        };

        updateContainerSize();
        const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => { cancelDrag(); updateContainerSize(); });
        if (containerRef.current) observer?.observe(containerRef.current);
        if (containerRef.current?.parentElement) observer?.observe(containerRef.current.parentElement);
        window.addEventListener('resize', updateContainerSize);
        return () => { observer?.disconnect(); window.removeEventListener('resize', updateContainerSize); };
    }, [activeTab]);

    // ========== Board Functions ==========
    const getVisualPosition = (todo: TodoItem) => {
        const cardWidth = noteSize;
        const cardHeight = noteSize;
        const padding = 20;

        const maxX = Math.max(padding, containerSize.width - cardWidth - padding);
        const maxY = Math.max(padding, containerSize.height - cardHeight - padding);

        return {
            x: Math.max(padding, Math.min(todo.x ?? 50, maxX)),
            y: Math.max(padding, Math.min(todo.y ?? 50, maxY))
        };
    };

    const loadTodos = async () => {
        const data = await db.todos.list(user.id);
        setTodos(data);
    };

    useRecordNavigation('todo', async target => {
        if (target.reminderId) {
            setActiveTab('reminders');
            setReminderId(target.reminderId);
            return;
        }
        if (target.checklistId) {
            const rows = await db.checklists.list(user.id);
            if (!rows.some(row=>row.id===target.checklistId)) throw new Error('该清单已不存在，请重新搜索。');
            setChecklists(rows); setActiveTab('checklist');
            focusSearchRecord('data-checklist-id',target.checklistId);
            return;
        }
        if (target.countdownId || target.action === 'newTodo' || target.action === 'newCountdown') {
            if (target.countdownId) setBoardSettings(readBoard());
            setActiveTab('board');
            setBoardAction(target);
            return;
        }
        if (!target.recordId) return;
        const rows = await db.todos.list(user.id), row = rows.find(item=>item.id===target.recordId);
        if (!row) throw new Error('该待办已不存在，请重新搜索。');
        setActiveTab('board'); setTodos(rows); setFrontNoteId(row.id);
        setEditingId(null);
        focusSearchRecord('data-todo-id',row.id);
    });

    const addNote = async (color: keyof typeof COLORS) => {
        if (!newText.trim()) return;

        const x = Math.floor(Math.random() * 200) + 50;
        const y = Math.floor(Math.random() * 200) + 50;
        const rotation = Math.random() * 6 - 3;

        if (!await persist(() => db.todos.add({
            userId: user.id,
            text: newText,
            isCompleted: false,
            color: color,
            createdAt: new Date().toISOString(),
            x,
            y,
            rotation
        }))) return;
        setNewText(current => current === newText ? '' : current);
        loadTodos();
    };

    const toggleComplete = async (id: string) => {
        await persist(async () => {
            const updated = await db.todos.mutate(user.id, current => current.map(t => t.id === id ? { ...t, isCompleted: !t.isCompleted } : t));
            setTodos(updated);
        });
    };

    const deleteTodo = async (id: string) => {
        if (currentEdit.current.id && !await saveCurrentEdit.current()) return;
        await persist(async () => {
            let patch: TodoUndo | null = null;
            const updated = await db.todos.mutate(user.id, current => {
                const next = current.filter(row => row.id !== id);
                patch = deletedNotes(current, next);
                return next;
            });
            setTodos(updated);
            if (patch) setUndoNotice({ id: ++undoSequence.current, label: '已删除便签', patch });
        });
    };

    const clearCompleted = async () => {
        if (currentEdit.current.id && !await saveCurrentEdit.current()) return;
        await persist(async () => {
            let removed = 0;
            let patch: TodoUndo | null = null;
            const updated = await db.todos.mutate(user.id, current => {
                const next = current.filter(row => !row.isCompleted);
                removed = current.length - next.length;
                patch = deletedNotes(current, next);
                return next;
            });
            setTodos(updated);
            if (removed && patch) setUndoNotice({ id: ++undoSequence.current, label: `已清理 ${removed} 张便签`, patch });
            else window.dispatchEvent(new CustomEvent('katanos:notify', { detail: { title: t('todo', lang), message: t('noCompleted', lang), type: 'info' } }));
        });
    };

    const autoArrange = async () => {
        if (!containerRef.current) return;
        if (editingId || drag.current || pendingMoves.current.size) return;
        const containerWidth = containerRef.current.parentElement?.clientWidth || containerRef.current.clientWidth;

        await persist(async () => {
          let patch: TodoUndo | null = null;
          const updated = await db.todos.mutate(user.id, current => {
            const next = arrangeNotes(current, containerWidth, noteSize);
            patch = arrangedNotes(current, next);
            return next;
          });
          setTodos(updated);
          if (updated.length && patch) setUndoNotice({ id: ++undoSequence.current, label: '已排列便签', patch });
        });
    };

    const undoBoardAction = async () => {
        if (!undoNotice || undoInFlight.current) return;
        const notice = undoNotice;
        undoInFlight.current = true;
        setUndoBusy(true);
        const saved = await persist(async () => {
            let skipped = 0;
            const updated = await db.todos.mutate(user.id, current => {
                const result = applyTodoUndo(current, notice.patch);
                skipped = result.skipped;
                return result.rows;
            });
            setTodos(updated);
            if (skipped) window.dispatchEvent(new CustomEvent('katanos:notify', { detail: { title: '撤销完成', message: '之后移动或修改过的便签已保留。', type: 'info' } }));
        });
        if (saved) setUndoNotice(current => current?.id === notice.id ? null : current);
        undoInFlight.current = false;
        setUndoBusy(false);
    };

    const startEditing = async (todo: TodoItem) => {
        const request = ++noteEditRequest.current;
        const hadDraft = Boolean(currentEdit.current.id || noteSaveInFlight.current);
        while (currentEdit.current.id || noteSaveInFlight.current) {
            if (!await saveCurrentEdit.current() || request !== noteEditRequest.current) return;
        }
        const latest = hadDraft ? (await db.todos.list(user.id)).find(row => row.id === todo.id) : todo;
        if (!latest || request !== noteEditRequest.current) return;
        currentEdit.current = { id: latest.id, text: latest.text };
        setEditingId(latest.id);
        setEditText(latest.text);
    };

    const saveEdit = (): Promise<boolean> => {
        if (noteSaveInFlight.current) return noteSaveInFlight.current;
        const task = (async () => {
            // 保存期间仍可打字。复用同一在途任务，写完最新草稿后才允许切换编辑目标。
            while (currentEdit.current.id) {
                const draft = currentEdit.current;
                if (!await persist(async () => {
                    const updated = await db.todos.mutate(user.id, current => {
                        if (!current.some(row => row.id === draft.id)) throw new Error('便签已不存在，草稿已保留。');
                        return current.map(t => t.id === draft.id ? { ...t, text: draft.text } : t);
                    });
                    setTodos(updated);
                })) return false;
                if (currentEdit.current.id === draft.id && currentEdit.current.text === draft.text) {
                    currentEdit.current = {id:null,text:''};
                    setEditingId(null);
                }
            }
            return true;
        })();
        noteSaveInFlight.current = task;
        void task.finally(() => { if (noteSaveInFlight.current === task) noteSaveInFlight.current = null; });
        return task;
    };
    saveCurrentEdit.current = saveEdit;

    const bringToFront = (id: string) => {
        // Reordering DOM nodes after pointerdown can cancel a touch sequence.
        // Raise the chosen note without detaching its captured pointer target.
        setFrontNoteId(id);
    };

    const paintDrag = () => {
        dragFrame.current = 0;
        const current = drag.current;
        if (!current?.started) return;
        current.node.style.transform = `translate3d(${current.x - current.originX}px, ${current.y - current.originY}px, 0) ${current.transform}`;
    };
    const updateDragPoint = (current: NoteDrag, clientX: number, clientY: number) => {
        current.x = Math.max(20, Math.min(current.originX + (clientX - current.startX) / current.scaleX, current.maxX));
        current.y = Math.max(20, Math.min(current.originY + (clientY - current.startY) / current.scaleY, current.maxY));
    };
    const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>, todo: TodoItem) => {
        suppressDragClick.current = null;
        if (drag.current || pendingMoves.current.has(todo.id) || editingId || isCompact || !event.isPrimary || event.button !== 0) return;
        if ((event.target as Element).closest('button,input,textarea,select,a,[contenteditable="true"]')) return;
        const board = containerRef.current;
        if (!board) return;
        const rect = board.getBoundingClientRect();
        const boardStyle = getComputedStyle(board);
        const origin = getVisualPosition(todo);
        const node = event.currentTarget;
        drag.current = {
            id: todo.id, pointerId: event.pointerId, node, startX: event.clientX, startY: event.clientY,
            originX: origin.x, originY: origin.y, x: origin.x, y: origin.y,
            scaleX: rect.width / parseFloat(boardStyle.width) || 1, scaleY: rect.height / parseFloat(boardStyle.height) || 1,
            viewportWidth: window.innerWidth, viewportHeight: window.innerHeight,
            maxX: Math.max(20, Math.min(board.clientWidth - node.offsetWidth - 20, containerSize.width - noteSize - 20)),
            maxY: Math.max(20, Math.min(board.clientHeight - node.offsetHeight - 20, containerSize.height - noteSize - 20)),
            started: false, transform: node.style.transform, opacity: node.style.opacity,
            willChange: node.style.willChange,
        };
        node.setPointerCapture(event.pointerId);
        event.preventDefault();
        bringToFront(todo.id);
    };
    const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
        const current = drag.current;
        if (!current || current.pointerId !== event.pointerId) return;
        if (!current.started) {
            if (Math.hypot(event.clientX - current.startX, event.clientY - current.startY) < 4) return;
            current.started = true;
            current.node.dataset.dragging = 'true';
            current.node.style.zIndex = '100';
            current.node.style.opacity = '0.95';
            current.node.style.willChange = 'transform';
            window.getSelection()?.removeAllRanges();
        }
        event.preventDefault();
        updateDragPoint(current, event.clientX, event.clientY);
        if (!dragFrame.current) dragFrame.current = requestAnimationFrame(paintDrag);
    };
    const handlePointerUp = async (event: React.PointerEvent<HTMLDivElement>) => {
        const current = drag.current;
        if (!current || current.pointerId !== event.pointerId) return;
        if (current.viewportWidth !== window.innerWidth || current.viewportHeight !== window.innerHeight) { cancelDrag(); return; }
        if (!current.started) { cancelDrag(); return; }
        updateDragPoint(current, event.clientX, event.clientY);
        cancelAnimationFrame(dragFrame.current);
        paintDrag();
        drag.current = null;
        suppressDragClick.current = current.id;
        delete current.node.dataset.dragging;
        current.node.style.opacity = current.opacity;
        if (current.node.hasPointerCapture(event.pointerId)) current.node.releasePointerCapture(event.pointerId);
        if (current.x === current.originX && current.y === current.originY) { restoreNote(current); return; }
        pendingMoves.current.set(current.id, current);
        current.node.dataset.pendingMove = 'true';
        if (!await persist(async () => {
            const updated = await db.todos.mutate(user.id, latest => latest.map(todo => todo.id === current.id ? { ...todo, x: current.x, y: current.y } : todo));
            setTodos(updated);
        })) {
            restoreNote(current);
            pendingMoves.current.delete(current.id);
        }
    };

    const renderTodoContent = (text: string) => {
        const lines = text.split('\n');
        return (
            <div className="space-y-1">
                {lines.map((line, index) => {
                    const trimmed = line.trim();
                    if (!trimmed) {
                        return <div key={`line-${index}`} className="h-3" />;
                    }
                    const orderedMatch = trimmed.match(/^(\d+)\.\s+(.*)$/);
                    if (orderedMatch) {
                        return (
                            <div key={`line-${index}`} className="flex gap-2">
                                <span className="font-semibold">{orderedMatch[1]}.</span>
                                <span translate="no" className="flex-1 break-words">{orderedMatch[2]}</span>
                            </div>
                        );
                    }
                    const bulletMatch = trimmed.match(/^[-•]\s*(.*)/);
                    if (bulletMatch) {
                        return (
                            <div key={`line-${index}`} className="flex gap-2">
                                <span className="font-semibold">-</span>
                                <span translate="no" className="flex-1 break-words">{bulletMatch[1]}</span>
                            </div>
                        );
                    }
                    return (
                        <div key={`line-${index}`} translate="no" className="break-words">
                            {line}
                        </div>
                    );
                })}
            </div>
        );
    };

    // ========== Checklist Functions ==========
    const loadChecklists = async () => {
        const data = await db.checklists.list(user.id);
        setChecklists(data);
    };

    const addChecklist = async () => {
        if (!newChecklistTitle.trim()) return;

        const colorKeys = Object.keys(COLORS) as Array<keyof typeof COLORS>;
        const randomColor = colorKeys[Math.floor(Math.random() * colorKeys.length)];
        const now = new Date().toISOString();

        if (!await persist(() => db.checklists.add({
            userId: user.id,
            title: newChecklistTitle.trim(),
            items: [],
            color: randomColor,
            createdAt: now,
            updatedAt: now
        }))) return;
        setNewChecklistTitle(current => current === newChecklistTitle ? '' : current);
        loadChecklists();
    };

    const deleteChecklist = async (id: string) => {
        if (currentChecklistEdit.current && !await saveCurrentChecklistEdit.current()) return;
        if (!await persist(() => db.checklists.delete(id))) return;
        loadChecklists();
    };

    const updateChecklist = (id: string, transform: (row: Checklist) => Checklist) => db.checklists.mutate(user.id, rows => {
        if (!rows.some(row => row.id === id)) throw new Error('清单已不存在，草稿已保留。');
        return rows.map(row => row.id === id ? { ...transform(row), updatedAt: new Date().toISOString() } : row);
    });

    const saveChecklistEdit = (): Promise<boolean> => {
        if (checklistSaveInFlight.current) return checklistSaveInFlight.current;
        const task = (async () => {
            while (currentChecklistEdit.current) {
                const draft = currentChecklistEdit.current;
                const text = draft.text.trim();
                if (!text) {
                    window.dispatchEvent(new CustomEvent('katanos:notify', { detail: { title: '请补充内容', message: draft.itemId ? '清单条目不能为空。' : '清单标题不能为空。', type: 'info' } }));
                    return false;
                }
                const saved = await persist(async () => {
                    const rows = await updateChecklist(draft.checklistId, row => {
                        const existing = draft.itemId ? row.items.find(item => item.id === draft.itemId)?.text : row.title;
                        if (existing === undefined || (existing !== draft.originalText && existing !== text)) throw new Error('内容已在其他位置修改，草稿已保留。');
                        return draft.itemId
                            ? { ...row, items: row.items.map(item => item.id === draft.itemId ? { ...item, text } : item) }
                            : { ...row, title: text };
                    });
                    setChecklists(rows);
                });
                if (!saved) {
                    // 外部更改时刷新清单底稿，保留输入框；取消后重新编辑即可使用最新内容。
                    await loadChecklists().catch(() => {});
                    return false;
                }
                const latest = currentChecklistEdit.current;
                if (latest?.checklistId === draft.checklistId && latest.itemId === draft.itemId) {
                    const next = latest.text === draft.text ? null : { ...latest, originalText: text };
                    currentChecklistEdit.current = next;
                    setChecklistEdit(next);
                }
            }
            return true;
        })();
        checklistSaveInFlight.current = task;
        void task.finally(() => { if (checklistSaveInFlight.current === task) checklistSaveInFlight.current = null; });
        return task;
    };
    saveCurrentChecklistEdit.current = saveChecklistEdit;

    const beginChecklistEdit = async (checklist: Checklist, item?: ChecklistItem) => {
        const request = ++checklistEditRequest.current;
        const hadDraft = Boolean(currentChecklistEdit.current || checklistSaveInFlight.current);
        while (currentChecklistEdit.current || checklistSaveInFlight.current) {
            if (!await saveCurrentChecklistEdit.current() || request !== checklistEditRequest.current) return;
        }
        const latest = hadDraft ? (await db.checklists.list(user.id)).find(row => row.id === checklist.id) : checklist;
        const text = item ? latest?.items.find(row => row.id === item.id)?.text : latest?.title;
        if (text === undefined || request !== checklistEditRequest.current) return;
        const draft = { checklistId: checklist.id, itemId: item?.id, text, originalText: text };
        currentChecklistEdit.current = draft;
        setChecklistEdit(draft);
    };
    const cancelChecklistEdit = () => { ++checklistEditRequest.current; currentChecklistEdit.current = null; setChecklistEdit(null); };
    const renderChecklistEditor = (label: string) => (
        <div className="flex-1 min-w-0 flex items-center gap-1">
            <input autoFocus aria-label={label} value={checklistEdit?.text ?? ''}
                onChange={event => { const next = currentChecklistEdit.current && { ...currentChecklistEdit.current, text: event.target.value }; currentChecklistEdit.current = next; setChecklistEdit(next); }}
                onBlur={saveChecklistEdit}
                onKeyDown={event => {
                    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                    if (event.key === 'Enter') { event.preventDefault(); void saveChecklistEdit(); }
                    if (event.key === 'Escape') { event.preventDefault(); cancelChecklistEdit(); }
                }}
                className="todo-edit-field min-w-0 w-full rounded-lg border px-2 py-1" />
            <button aria-label="保存编辑" onMouseDown={event => event.preventDefault()} onClick={saveChecklistEdit} className="todo-confirm p-1.5 shrink-0 rounded-lg"><Check size={16}/></button>
            <button aria-label="取消编辑" onMouseDown={event => event.preventDefault()} onClick={cancelChecklistEdit} className="p-1.5 shrink-0 rounded-lg hover:bg-white/10 text-slate-300"><X size={16}/></button>
        </div>
    );

    const addItemToChecklist = async (checklistId: string) => {
        const text = newItemTexts[checklistId]?.trim();
        if (!text) return;

        const checklist = checklists.find(c => c.id === checklistId);
        if (!checklist) return;

        const newItem: ChecklistItem = {
            id: uuidv4(),
            text,
            isChecked: false,
            order: checklist.items.length
        };

        if (!await persist(async () => {
            setChecklists(await updateChecklist(checklistId, current => ({ ...current, items: [...current.items, { ...newItem, order: current.items.length }] })));
        })) return;

        setNewItemTexts(prev => ({ ...prev, [checklistId]: prev[checklistId] === newItemTexts[checklistId] ? '' : prev[checklistId] }));
        loadChecklists();
    };

    const toggleItemCheck = async (checklistId: string, itemId: string) => {
        const checklist = checklists.find(c => c.id === checklistId);
        if (!checklist) return;

        if (!await persist(async () => {
            setChecklists(await updateChecklist(checklistId, current => ({ ...current, items: current.items.map(item => item.id === itemId ? { ...item, isChecked: !item.isChecked } : item) })));
        })) return;
        loadChecklists();
    };

    const deleteItem = async (checklistId: string, itemId: string) => {
        const checklist = checklists.find(c => c.id === checklistId);
        if (!checklist) return;
        if (currentChecklistEdit.current && !await saveCurrentChecklistEdit.current()) return;

        if (!await persist(async () => {
            setChecklists(await updateChecklist(checklistId, current => ({ ...current, items: current.items.filter(item => item.id !== itemId) })));
        })) return;
        loadChecklists();
    };

    // ========== Render ==========
    return (
        <PageAppearanceEditor user={user} page={activeTab==='board'?'todo.board':activeTab==='checklist'?'todo.checklist':'todo.reminders'}>
        <div className="todo-page min-h-0 md:h-full md:overflow-hidden flex flex-col">
            {/* Header with Tabs */}
            <div className="todo-toolbar mb-6 flex flex-wrap items-center justify-between gap-4">
                {/* Tabs */}
                <div className="flex flex-wrap items-center gap-3">
                    <div className="todo-tabs">
                        <button
                            onClick={() => setActiveTab('board')}
                            aria-pressed={activeTab === 'board'}
                            className="todo-tab"
                        >
                            <StickyNote size={16} />
                            {t('tabBoard', lang)}
                        </button>
                        <button
                            onClick={() => setActiveTab('checklist')}
                            aria-pressed={activeTab === 'checklist'}
                            className="todo-tab"
                        >
                            <ListChecks size={16} />
                            {t('tabChecklist', lang)}
                        </button>
                        <button
                            onClick={() => setActiveTab('reminders')}
                            aria-pressed={activeTab === 'reminders'}
                            className="todo-tab"
                        ><Bell size={16} /> 提醒事项</button>
                    </div>
                </div>

                {/* Board actions (only visible on board tab) */}
                <div className="todo-actions flex flex-wrap items-center gap-2">
                    <span className="studio-edit-slot" />
                    {activeTab === 'board' && <>
                        {needsFit && todos.length > 0 && <button type="button" className="todo-action"
                            title={isCompact ? '按保存的位置查看和拖动便签' : '临时按窗口宽度显示，不修改便签位置'}
                            disabled={!!editingId} onClick={() => setShowPositions(isCompact)}>
                            {isCompact ? '自由拖动' : '适应窗口'}
                        </button>}
                        <button
                            onClick={autoArrange}
                            title="按可用宽度重新排列并保存位置，可撤销"
                            disabled={!!editingId || !todos.length}
                            className="todo-action"
                        >
                            <LayoutGrid size={16} /> {t('arrange', lang)}
                        </button>
                        <button
                            onClick={clearCompleted}
                            className="todo-action todo-delete-action"
                        >
                            <Trash2 size={16} /> {t('clearCompleted', lang)}
                        </button>
                    </>}
                </div>
            </div>

            {activeTab === 'reminders' && <div className="todo-reminders min-h-0 flex-1 overflow-y-auto">
                <ReminderHome user={user} reminderId={reminderId} onHandled={() => setReminderId(undefined)}/>
            </div>}

            {/* Board Tab Content */}
            {activeTab === 'board' && (
                <>
                    <section className="todo-unified-board" style={{ "--note-font-size": fontSize + "px", "--note-size": noteSize + "px" } as React.CSSProperties}>
                    <div className="todo-composer p-4 flex flex-col sm:flex-row sm:items-center gap-4 relative w-full">
                        <textarea
                            id="todo-quick-input"
                            aria-label={t('writeNote', lang)}
                            value={newText}
                            onChange={e => setNewText(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                                    e.preventDefault();
                                    addNote('yellow');
                                }
                            }}
                            placeholder={t('writeNote', lang)}
                            rows={1}
                            className="w-full sm:flex-1 bg-transparent border-none outline-none text-lg leading-relaxed resize-none"
                        />
                        <div className="todo-note-settings">
                            <label>字号<select value={fontSize} onChange={e => { const value = Number(e.target.value); void saveBoard(() => ({fontSize:value})); }}>
                                {[16,18,20,24,28,32].map(size => <option key={size} value={size}>{size}</option>)}
                            </select></label>
                            <label>便签大小<select value={noteSize} onChange={e => { const value = Number(e.target.value); void saveBoard(() => ({noteSize:value})); }}>
                                {[[192,'小'],[256,'标准'],[320,'大']].map(([size,label]) => <option key={size} value={size}>{label}</option>)}
                            </select></label>
                            <label>倒计时大小<select value={boardSettings.countdownSize??'standard'} onChange={e=>{
                                const countdownSize=e.target.value as ReminderBoardSettings['countdownSize'];
                                void saveBoard(()=>({countdownSize}));
                            }}>
                                <option value="small">小</option><option value="standard">标准</option><option value="large">大</option>
                            </select></label>
                        </div>
                        <div className="todo-colors flex flex-wrap gap-2 sm:justify-start justify-center">
                            {(Object.keys(COLORS) as Array<keyof typeof COLORS>).map(color => (
                                <button
                                    key={color}
                                    onClick={() => addNote(color)}
                                    aria-label={`添加${NOTE_COLOR_NAMES[color]}便签`}
                                    title={`添加${NOTE_COLOR_NAMES[color]}便签`}
                                    className={`todo-swatch w-8 h-8 rounded-full ${COLORS[color].split(' ')[0]}`}
                                />
                            ))}
                        </div>
                    </div>

                    {/* Canvas Area */}
                    <div className="todo-canvas w-full md:flex-1 min-h-[420px] md:min-h-0 overflow-auto custom-scrollbar">
                        <div
                            ref={containerRef}
                            data-todo-board
                            data-fit={isCompact}
                            style={isCompact ? undefined : extent}
                            className={`relative min-h-[420px] ${isCompact ? 'grid auto-rows-max gap-5 p-4' : 'h-full cursor-crosshair'}`}
                        >
                            {todos.length === 0 && (
                                <div className="todo-empty absolute inset-0 flex flex-col gap-3 items-center justify-center pointer-events-none">
                                    <StickyNote size={28} strokeWidth={1.5} aria-hidden="true" />
                                    <p className="text-sm">{t('emptyBoard', lang)}</p>
                                </div>
                            )}

                            {todos.map(todo => {
                                const isEditing = editingId === todo.id;
                                const visualPos = getVisualPosition(todo);
                                const itemStyle = isCompact
                                    ? { transform: 'rotate(0deg)' }
                                    : {
                                        left: visualPos.x,
                                        top: visualPos.y,
                                        transform: `rotate(${todo.rotation || 0}deg) scale(1)`,
                                        zIndex: isEditing ? 100 : frontNoteId === todo.id ? 20 : 10,
                                        opacity: 1,
                                        touchAction: isEditing ? 'auto' : 'none',
                                    };

                                return (
                                    <div
                                        key={todo.id}
                                        data-todo-id={todo.id}
                                        onPointerDown={(event) => handlePointerDown(event, todo)}
                                        onPointerMove={handlePointerMove}
                                        onPointerUp={handlePointerUp}
                                        onPointerCancel={(event) => { if (drag.current?.pointerId === event.pointerId) cancelDrag(); }}
                                        onLostPointerCapture={(event) => { if (drag.current?.pointerId === event.pointerId) cancelDrag(); }}
                                        onClickCapture={(event) => {
                                            if (suppressDragClick.current === todo.id) { event.preventDefault(); event.stopPropagation(); suppressDragClick.current = null; }
                                        }}
                                        onDoubleClick={(event) => { if (!(event.target as Element).closest('button,input,textarea')) startEditing(todo); }}
                                        className={`relative w-full min-h-[200px] md:absolute md:w-64 md:h-64 ${!isEditing && !isCompact ? 'cursor-grab data-[dragging=true]:cursor-grabbing' : ''}`}
                                        style={itemStyle}
                                    >
                                        {/* Pin */}
                                        <div className="absolute -top-3 left-1/2 -translate-x-1/2 w-4 h-4 rounded-full bg-red-500 shadow-lg border border-red-700 z-20 pointer-events-none">
                                            <div className="absolute top-1 left-1 w-1 h-1 bg-white/50 rounded-full"></div>
                                        </div>

                                        {/* Paper */}
                                        <div
                                            className={`hk-note-paper group w-full h-full p-5 shadow-xl flex flex-col hover:shadow-2xl transition-shadow ${COLORS[todo.color]}`}
                                            style={{ clipPath: 'polygon(0% 0%, 100% 0%, 100% 85%, 85% 100%, 0% 100%)' }}
                                        >
                                            {isEditing ? (
                                                <textarea
                                                    value={editText}
                                                    onChange={(e) => { currentEdit.current = { id: todo.id, text: e.target.value }; setEditText(e.target.value); }}
                                                    onBlur={saveEdit}
                                                    onKeyDown={(e) => {
                                                        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                                                        if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Escape') {
                                                            e.preventDefault();
                                                            void saveEdit();
                                                        }
                                                    }}
                                                    autoFocus
                                                    className="w-full flex-1 bg-transparent border-none outline-none resize-none font-handwriting text-xl leading-snug text-inherit pr-1"
                                                    style={{
                                                        scrollbarWidth: 'thin',
                                                        scrollbarColor: `${SCROLL_COLORS[todo.color]}40 transparent`,
                                                    }}
                                                />
                                            ) : (
                                                <div
                                                    className={`font-handwriting text-xl leading-snug break-words flex-1 overflow-y-auto pr-1 scrollbar-on-hover ${todo.isCompleted ? 'line-through opacity-50' : ''}`}
                                                    style={{
                                                        '--scrollbar-thumb': `${SCROLL_COLORS[todo.color]}80`,
                                                        // This inner scroll container otherwise claims touch
                                                        // panning before the board's drag surface can handle it.
                                                        touchAction: isCompact ? 'auto' : 'none',
                                                    } as React.CSSProperties}
                                                >
                                                    {renderTodoContent(todo.text)}
                                                </div>
                                            )}

                                            <div className="flex justify-between items-center mt-2 border-t border-black/10 pt-2">
                                                <button
                                                    onClick={() => toggleComplete(todo.id)}
                                                    className="p-1.5 hover:bg-black/10 rounded-full cursor-pointer transition-colors"
                                                    onMouseDown={(e) => e.stopPropagation()}
                                                    title={t('markDone', lang)}
                                                >
                                                    <Check size={18} className={todo.isCompleted ? 'text-green-800 font-bold' : 'opacity-40'} />
                                                </button>

                                                {!isEditing && (
                                                    <button
                                                        onClick={() => startEditing(todo)}
                                                        className="p-1.5 hover:bg-black/10 rounded-full cursor-pointer transition-colors opacity-70 hover:opacity-100 focus-visible:opacity-100"
                                                        onMouseDown={(e) => e.stopPropagation()}
                                                        title={t('edit', lang)}
                                                    >
                                                        <Edit2 size={16} />
                                                    </button>
                                                )}

                                                <button
                                                    onClick={() => deleteTodo(todo.id)}
                                                    className="p-1.5 hover:bg-black/10 rounded-full text-red-800/60 hover:text-red-900 cursor-pointer transition-colors"
                                                    onMouseDown={(e) => e.stopPropagation()}
                                                    title={t('delete', lang)}
                                                >
                                                    <X size={18} />
                                                </button>
                                            </div>
                                        </div>

                                        {/* Folded Corner */}
                                        <div
                                            className="hk-note-fold absolute bottom-0 right-0 w-[15%] h-[15%] bg-black/10 pointer-events-none"
                                            style={{
                                                clipPath: 'polygon(0 0, 0 100%, 100% 0)',
                                                background: 'linear-gradient(135deg, transparent 50%, rgba(0,0,0,0.1) 50%)',
                                            }}
                                        />

                                    </div>
                                );
                            })}
                        </div>
                    </div>

                    <BoardCountdowns settings={boardSettings} save={saveBoard}/>
                    </section>
                    {undoNotice && (
                        <div role="status" className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[110] flex items-center gap-4 max-w-[calc(100vw-2rem)] rounded-2xl border border-white/15 bg-slate-900/95 px-4 py-3 shadow-xl text-sm text-slate-100">
                            <span>{undoNotice.label}</span>
                            <button disabled={undoBusy} onClick={undoBoardAction} className="flex items-center gap-1.5 shrink-0 rounded-lg px-2 py-1 font-semibold text-slate-100 bg-white/10 hover:bg-white/20 disabled:opacity-50"><Undo2 size={16}/>{undoBusy ? '正在撤销…' : '撤销'}</button>
                            <button disabled={undoBusy} aria-label="关闭撤销提示" onClick={() => setUndoNotice(null)} className="rounded-lg p-1 hover:bg-white/10 text-slate-400"><X size={16}/></button>
                        </div>
                    )}
                </>
            )}

            {/* Checklist Tab Content */}
            {activeTab === 'checklist' && (
                <div className="todo-checklists flex-1 overflow-auto custom-scrollbar">
                    {/* New Checklist Input */}
                    <div className="todo-list-composer p-4 rounded-2xl flex items-center gap-4 max-w-md mb-6">
                        <input
                            type="text"
                            value={newChecklistTitle}
                            onChange={e => setNewChecklistTitle(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                                    e.preventDefault();
                                    addChecklist();
                                }
                            }}
                            placeholder={t('checklistTitlePlaceholder', lang)}
                            className="flex-1 min-w-0 bg-transparent border-none outline-none text-lg"
                        />
                        <button
                            onClick={addChecklist}
                            className="todo-add p-2 rounded-xl transition-colors"
                            aria-label={t('newChecklist', lang)}
                        >
                            <Plus size={20} />
                        </button>
                    </div>

                    {/* Checklists Grid */}
                    {checklists.length === 0 ? (
                        <div className="todo-muted flex items-center justify-center h-64">
                            <p className="text-lg">{t('noChecklists', lang)}</p>
                        </div>
                    ) : (
                        <div className="todo-checklist-grid grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                            {checklists.map(checklist => {
                                const checkedCount = checklist.items.filter(i => i.isChecked).length;
                                const totalCount = checklist.items.length;

                                return (
                                    <div
                                        key={checklist.id}
                                        data-checklist-id={checklist.id}
                                        className="todo-checklist rounded-2xl p-4"
                                        style={{'--todo-category': SCROLL_COLORS[checklist.color]} as React.CSSProperties}
                                    >
                                        {/* Header */}
                                        <div className="flex items-center justify-between gap-2 mb-3">
                                            {checklistEdit?.checklistId === checklist.id && !checklistEdit.itemId ? renderChecklistEditor('清单标题') : (
                                                <button onClick={() => beginChecklistEdit(checklist)} title="编辑清单标题" className="group min-w-0 flex-1 flex items-center gap-2 text-left font-bold text-lg">
                                                    <span translate="no" className="break-words min-w-0">{checklist.title}</span><Edit2 size={14} className="shrink-0 opacity-70 group-hover:opacity-100 group-focus-within:opacity-100"/>
                                                </button>
                                            )}
                                            <div className="flex items-center gap-2 shrink-0">
                                                {totalCount > 0 && (
                                                    <span className="todo-muted text-xs font-medium">
                                                        {checkedCount}/{totalCount} {t('checkedItems', lang)}
                                                    </span>
                                                )}
                                                <button
                                                    onClick={() => deleteChecklist(checklist.id)}
                                                    className="p-1 rounded-lg transition-colors todo-delete-action"
                                                    title={t('deleteChecklist', lang)}
                                                >
                                                    <Trash2 size={14} />
                                                </button>
                                            </div>
                                        </div>

                                        {/* Items */}
                                        <div className="todo-checklist-items space-y-2 mb-3 max-h-64 overflow-auto custom-scrollbar">
                                            {checklist.items.length === 0 ? (
                                                <p className="todo-muted text-sm italic">{t('emptyChecklist', lang)}</p>
                                            ) : (
                                                checklist.items.map(item => (
                                                    <div
                                                        key={item.id}
                                                        className="flex items-center gap-2 group"
                                                    >
                                                        <button
                                                            onClick={() => toggleItemCheck(checklist.id, item.id)}
                                                            className={`w-5 h-5 shrink-0 rounded border-2 flex items-center justify-center transition-colors ${item.isChecked
                                                                ? 'bg-emerald-500 border-emerald-500'
                                                                : 'border-slate-400 hover:border-slate-300 bg-white/5'
                                                                }`}
                                                            aria-label={item.isChecked ? '标为未完成' : '标为完成'}
                                                        >
                                                            {item.isChecked && <Check size={12} className="text-white" />}
                                                        </button>
                                                        {checklistEdit?.checklistId === checklist.id && checklistEdit.itemId === item.id ? renderChecklistEditor('清单条目') : (
                                                            <button onClick={() => beginChecklistEdit(checklist, item)} title="编辑清单条目" className={`flex-1 min-w-0 text-left break-words text-sm ${item.isChecked ? 'line-through todo-muted' : ''}`}>
                                                                <span translate="no">{item.text}</span>
                                                            </button>
                                                        )}
                                                        <button
                                                            onClick={() => deleteItem(checklist.id, item.id)}
                                                            className="p-1 shrink-0 opacity-60 group-hover:opacity-100 focus-visible:opacity-100 rounded transition-opacity todo-delete-action"
                                                            aria-label={t('delete', lang)}
                                                        >
                                                            <X size={12} />
                                                        </button>
                                                    </div>
                                                ))
                                            )}
                                        </div>

                                        {/* Add Item Input */}
                                        <div className="todo-checklist-entry flex items-center gap-2 pt-2 border-t">
                                            <input
                                                type="text"
                                                value={newItemTexts[checklist.id] || ''}
                                                onChange={e => setNewItemTexts(prev => ({ ...prev, [checklist.id]: e.target.value }))}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                                                        e.preventDefault();
                                                        addItemToChecklist(checklist.id);
                                                    }
                                                }}
                                                placeholder={t('itemPlaceholder', lang)}
                                                className="flex-1 min-w-0 bg-transparent border-none outline-none text-sm"
                                                aria-label={t('itemPlaceholder', lang)}
                                            />
                                            <button
                                                onClick={() => addItemToChecklist(checklist.id)}
                                                className="todo-action px-3 py-1 text-sm"
                                            >
                                                {t('addItem', lang)}
                                            </button>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
            )}
        </div>
        </PageAppearanceEditor>
    );
};

export default Todo;
