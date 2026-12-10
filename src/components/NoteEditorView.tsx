import React, { useState, useRef, useEffect, useCallback } from 'react';
import { 
  ChevronLeft, 
  ChevronDown,
  Check,
  Lock, 
  Unlock, 
  Plus, 
  Share2, 
  Maximize2, 
  Minimize2, 
  Search, 
  MoreVertical, 
  Folder, 
  FileUp, 
  Image as ImageIcon, 
  Mic, 
  PenTool, 
  CheckSquare, 
  Download, 
  Trash2, 
  Clock, 
  Tag, 
  X,
  Eye,
  Edit3,
  Palette,
  FileText
} from 'lucide-react';
import { Note, SPenToolMode, DrawingData, AudioRecording, PdfAttachment, ImageAttachment, TaskItem } from '../types';
import { RightFloatingToolbar } from './RightFloatingToolbar';
import { VoiceRecorder } from './VoiceRecorder';
import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import TiptapImage from '@tiptap/extension-image';
import Placeholder from '@tiptap/extension-placeholder';

const DEFAULT_FOLDERS = ['新筆記', '工作', '個人', '點子', '日記', '待辦事項'];

const prepareHtmlForEditor = (content: string, images: ImageAttachment[] = []) => {
  if (!content) {
    if (images && images.length > 0) {
      return images.map((img) => `<p><img src="${img.dataUrl}" alt="${img.name}" /></p>`).join('');
    }
    return '';
  }
  
  let html = content;
  
  // 1. 為了向下相容舊版的 Markdown 語法，如果發現 ![alt](img-id) 就轉換成真實圖片
  html = html.replace(/!\[(.*?)\]\((img-[^)]+)\)/g, (_match, alt, id) => {
    const imgObj = images.find((i) => i.id === id);
    if (imgObj) {
      return `<img src="${imgObj.dataUrl}" alt="${alt}" />`;
    }
    return '';
  });
  
  const div = document.createElement('div');
  div.innerHTML = html;
  const imgs = div.querySelectorAll('img');
  imgs.forEach((img) => {
    const src = img.getAttribute('src');
    if (src && src.startsWith('img-')) {
      const imgObj = images.find((i) => i.id === src);
      if (imgObj) {
        img.setAttribute('src', imgObj.dataUrl);
      }
    }
  });

  // 2. 自動恢復機制：如果有已上傳的圖片附件尚未出現在內文中，自動補回內文最上方
  const renderedSrcs = new Set(Array.from(div.querySelectorAll('img')).map((img) => img.getAttribute('src')));
  const missingImages = (images || []).filter(
    (img) => !renderedSrcs.has(img.dataUrl) && !renderedSrcs.has(img.id)
  );
  if (missingImages.length > 0) {
    const missingHtml = missingImages.map((img) => `<p><img src="${img.dataUrl}" alt="${img.name}" /></p>`).join('');
    return missingHtml + div.innerHTML;
  }

  return div.innerHTML;
};

interface NoteEditorViewProps {
  note: Note;
  onUpdateNote: (updatedNote: Note) => void;
  onDeleteNote: (id: string) => void;
  onBackToGallery: () => void;
  autoSaveStatus: 'saved' | 'saving' | 'idle';
  folders?: string[];
  onCreateFolder?: (folderName: string) => void;
}

export const NoteEditorView: React.FC<NoteEditorViewProps> = ({
  note,
  onUpdateNote,
  onDeleteNote,
  onBackToGallery,
  autoSaveStatus,
  folders,
  onCreateFolder,
}) => {
  // Read mode / Edit mode switch
  const [isReadOnly, setIsReadOnly] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Folder dropdown states
  const [isFolderMenuOpen, setIsFolderMenuOpen] = useState(false);
  const [isAddingFolder, setIsAddingFolder] = useState(false);
  const [newFolderNameInput, setNewFolderNameInput] = useState('');

  const availableFolders = Array.from(
    new Set(['未分類', ...(folders || []), ...DEFAULT_FOLDERS, note.folder || '未分類'])
  ).filter(Boolean);

  // S-Pen tool & canvas state
  const [toolMode, setToolMode] = useState<SPenToolMode>('text');
  const [penColor, setPenColor] = useState('#FFFFFF');
  const [penWidth, setPenWidth] = useState(3);
  const [highlighterColor, setHighlighterColor] = useState('#FDE047');
  const [highlighterWidth, setHighlighterWidth] = useState(16);
  const [eraserMode, setEraserMode] = useState<'stroke' | 'selection'>('stroke');
  const [eraserWidth, setEraserWidth] = useState(30);

  // Selection Eraser / Area Selection State
  const [selectionStart, setSelectionStart] = useState<{ x: number; y: number } | null>(null);
  const [selectionCurrent, setSelectionCurrent] = useState<{ x: number; y: number } | null>(null);
  const canvasSnapshotRef = useRef<ImageData | null>(null);

  // Zoom controller state (50% - 200%)
  const [zoomScale, setZoomScale] = useState<number>(100);

  // Menus and Modal Popovers
  const [isInsertMenuOpen, setIsInsertMenuOpen] = useState(false);
  const [isMoreMenuOpen, setIsMoreMenuOpen] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [inNoteSearchQuery, setInNoteSearchQuery] = useState('');
  const [newTaskInput, setNewTaskInput] = useState('');
  const [tagInput, setTagInput] = useState('');
  const [newTaskText, setNewTaskText] = useState('');
  const [isTodoVisible, setIsTodoVisible] = useState(false);
  const [previewPdfIds, setPreviewPdfIds] = useState<Set<string>>(new Set());
  const [isPreviewMode, setIsPreviewMode] = useState(false);

  // Paper Canvas & Drawing History
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const paperContainerRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const voiceRecorderRef = useRef<HTMLDivElement | null>(null);
  const [isDrawing, setIsDrawing] = useState(false);
  const tempCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Initialize Tiptap Editor
  const editor = useEditor({
    extensions: [
      StarterKit,
      TiptapImage.configure({ inline: true, allowBase64: true }),
      Placeholder.configure({
        placeholder: '在此輸入筆記內容...',
      }),
    ],
    content: prepareHtmlForEditor(note.content, note.images || []),
    editable: !isReadOnly,
    editorProps: {
      attributes: {
        class: 'w-full min-h-[300px] bg-transparent focus:outline-none leading-relaxed text-sm md:text-base font-sans overflow-hidden text-slate-900 dark:text-white prose dark:prose-invert max-w-none',
      },
    },
    onUpdate: ({ editor }) => {
      const html = editor.getHTML();
      handleFieldChange({ content: html });
    },
  });

  // Sync Tiptap read-only state
  useEffect(() => {
    if (editor) {
      editor.setEditable(!isReadOnly);
    }
  }, [isReadOnly, editor]);

  // Handle switching between different notes cleanly (including empty new notes)
  useEffect(() => {
    if (editor) {
      editor.commands.setContent(prepareHtmlForEditor(note.content, note.images || []), { emitUpdate: false });
    }
  }, [note.id, editor]);

  // Auto-expand textarea to fit all content on page surface without scrollbar
  const adjustTextareaHeight = useCallback(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = `${Math.max(300, textareaRef.current.scrollHeight)}px`;
    }
  }, []);

  useEffect(() => {
    adjustTextareaHeight();
  }, [note.content, adjustTextareaHeight]);

  // Unified Note State Snapshot Interface for Undo/Redo
  interface HistorySnapshot {
    title: string;
    content: string;
    tasks: TaskItem[];
    canvasData: ImageData | null;
  }

  // Unified Undo/Redo History Stack
  const historyStackRef = useRef<HistorySnapshot[]>([]);
  const historyIndexRef = useRef<number>(-1);
  const textDebounceTimerRef = useRef<NodeJS.Timeout | null>(null);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const initializedNoteIdRef = useRef<string | null>(null);

  const updateUndoRedoState = useCallback(() => {
    const hasPendingText = textDebounceTimerRef.current !== null;
    setCanUndo(historyIndexRef.current > 0 || hasPendingText);
    setCanRedo(historyIndexRef.current < historyStackRef.current.length - 1);
  }, []);

  const noteRef = useRef<Note>(note);
  useEffect(() => {
    noteRef.current = note;
  }, [note]);

  // Record text field change (content, title, tasks) with debounced history snapshot
  const handleFieldChange = (fields: Partial<Note>) => {
    const currentNote = noteRef.current;
    const updated: Note = {
      ...currentNote,
      ...fields,
      updatedAt: new Date().toISOString(),
    };
    noteRef.current = updated;
    onUpdateNote(updated);

    if (textDebounceTimerRef.current) {
      clearTimeout(textDebounceTimerRef.current);
    }

    textDebounceTimerRef.current = setTimeout(() => {
      textDebounceTimerRef.current = null;

      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      let currentCanvasData: ImageData | null = null;
      if (canvas && ctx) {
        try {
          currentCanvasData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        } catch (e) {
          // ignore
        }
      } else if (historyIndexRef.current >= 0 && historyStackRef.current[historyIndexRef.current]) {
        currentCanvasData = historyStackRef.current[historyIndexRef.current].canvasData;
      }

      const latest = noteRef.current;
      const newSnapshot: HistorySnapshot = {
        title: fields.title !== undefined ? fields.title : latest.title,
        content: fields.content !== undefined ? fields.content : latest.content,
        tasks: fields.tasks !== undefined ? fields.tasks : (latest.tasks || []),
        canvasData: currentCanvasData,
      };

      const topSnapshot = historyStackRef.current[historyIndexRef.current];
      if (
        !topSnapshot ||
        topSnapshot.title !== newSnapshot.title ||
        topSnapshot.content !== newSnapshot.content ||
        JSON.stringify(topSnapshot.tasks) !== JSON.stringify(newSnapshot.tasks)
      ) {
        const nextIndex = historyIndexRef.current + 1;
        const newHistory = historyStackRef.current.slice(0, nextIndex);
        newHistory.push(newSnapshot);
        if (newHistory.length > 50) newHistory.shift();
        historyStackRef.current = newHistory;
        historyIndexRef.current = newHistory.length - 1;
      }
      updateUndoRedoState();
    }, 350);

    updateUndoRedoState();
  };

  const flushPendingTextHistory = useCallback(() => {
    if (textDebounceTimerRef.current) {
      clearTimeout(textDebounceTimerRef.current);
      textDebounceTimerRef.current = null;

      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      let currentCanvasData: ImageData | null = null;
      if (canvas && ctx) {
        try {
          currentCanvasData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        } catch (e) {
          // ignore
        }
      } else if (historyIndexRef.current >= 0 && historyStackRef.current[historyIndexRef.current]) {
        currentCanvasData = historyStackRef.current[historyIndexRef.current].canvasData;
      }

      const latest = noteRef.current;
      const currentSnapshot: HistorySnapshot = {
        title: latest.title,
        content: latest.content,
        tasks: latest.tasks || [],
        canvasData: currentCanvasData,
      };

      const topSnapshot = historyStackRef.current[historyIndexRef.current];
      if (
        !topSnapshot ||
        topSnapshot.title !== currentSnapshot.title ||
        topSnapshot.content !== currentSnapshot.content ||
        JSON.stringify(topSnapshot.tasks) !== JSON.stringify(currentSnapshot.tasks)
      ) {
        const nextIndex = historyIndexRef.current + 1;
        const newHistory = historyStackRef.current.slice(0, nextIndex);
        newHistory.push(currentSnapshot);
        if (newHistory.length > 50) newHistory.shift();
        historyStackRef.current = newHistory;
        historyIndexRef.current = newHistory.length - 1;
      }
    }
  }, [note.title, note.content, note.tasks]);

  const handleAddTask = useCallback(() => {
    const trimmed = newTaskInput.trim();
    if (!trimmed) return;
    const newTask: TaskItem = {
      id: `task-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      text: trimmed,
      completed: false,
    };
    const updated = [...(note.tasks || []), newTask];
    handleFieldChange({ tasks: updated });
    setNewTaskInput('');
  }, [newTaskInput, note.tasks]);

  const handleDeleteTask = useCallback((taskId: string) => {
    const updated = (note.tasks || []).filter((t) => t.id !== taskId);
    handleFieldChange({ tasks: updated });
  }, [note.tasks]);

  const saveCanvasState = useCallback(() => {
    if (textDebounceTimerRef.current) {
      clearTimeout(textDebounceTimerRef.current);
      textDebounceTimerRef.current = null;
    }

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    try {
      const latest = noteRef.current;
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const newSnapshot: HistorySnapshot = {
        title: latest.title,
        content: latest.content,
        tasks: latest.tasks || [],
        canvasData: imgData,
      };

      const nextIndex = historyIndexRef.current + 1;
      const newHistory = historyStackRef.current.slice(0, nextIndex);
      newHistory.push(newSnapshot);
      if (newHistory.length > 50) {
        newHistory.shift();
      }
      historyStackRef.current = newHistory;
      historyIndexRef.current = newHistory.length - 1;
      updateUndoRedoState();

      const dataUrl = canvas.toDataURL('image/png');
      if (dataUrl) {
        const drawingItem: DrawingData = {
          id: 'draw-overlay',
          dataUrl,
          createdAt: new Date().toISOString(),
        };
        const updated = {
          ...latest,
          drawings: [drawingItem],
          updatedAt: new Date().toISOString(),
        };
        noteRef.current = updated;
        onUpdateNote(updated);
      }
    } catch (err) {
      console.error('Error saving canvas state:', err);
    }
  }, [onUpdateNote, updateUndoRedoState]);

  const restoreSnapshot = useCallback((snapshot: HistorySnapshot) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');

    if (canvas && ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (snapshot.canvasData) {
        ctx.putImageData(snapshot.canvasData, 0, 0);
      }
    }

    const latest = noteRef.current;
    const dataUrl = canvas ? canvas.toDataURL('image/png') : '';
    const drawings = dataUrl ? [{ id: 'draw-overlay', dataUrl, createdAt: new Date().toISOString() }] : [];

    if (editor) {
      editor.commands.setContent(prepareHtmlForEditor(snapshot.content, latest.images || []), { emitUpdate: false });
    }

    const updated: Note = {
      ...latest,
      title: snapshot.title,
      content: snapshot.content,
      tasks: snapshot.tasks,
      drawings,
      updatedAt: new Date().toISOString(),
    };
    noteRef.current = updated;
    onUpdateNote(updated);

    setTimeout(() => {
      adjustTextareaHeight();
    }, 0);
  }, [editor, onUpdateNote, adjustTextareaHeight]);

  const handleUndo = useCallback(() => {
    flushPendingTextHistory();
    if (historyIndexRef.current > 0) {
      const prevIndex = historyIndexRef.current - 1;
      historyIndexRef.current = prevIndex;
      const snapshot = historyStackRef.current[prevIndex];
      if (snapshot) {
        restoreSnapshot(snapshot);
      }
      updateUndoRedoState();
    }
  }, [flushPendingTextHistory, restoreSnapshot, updateUndoRedoState]);

  const handleRedo = useCallback(() => {
    flushPendingTextHistory();
    if (historyIndexRef.current < historyStackRef.current.length - 1) {
      const nextIndex = historyIndexRef.current + 1;
      historyIndexRef.current = nextIndex;
      const snapshot = historyStackRef.current[nextIndex];
      if (snapshot) {
        restoreSnapshot(snapshot);
      }
      updateUndoRedoState();
    }
  }, [flushPendingTextHistory, restoreSnapshot, updateUndoRedoState]);

  // Keyboard shortcut listener for Ctrl+Z / Ctrl+Y / Cmd+Z / Cmd+Shift+Z
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isReadOnly) return;
      const target = e.target as HTMLElement | null;
      const isEditingText =
        toolMode === 'text' &&
        (target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.closest('.ProseMirror'));
      if (isEditingText) return; // Let Tiptap / native input handle text undo/redo

      const isCmdOrCtrl = e.metaKey || e.ctrlKey;
      if (isCmdOrCtrl && !e.shiftKey && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        handleUndo();
      } else if (
        (isCmdOrCtrl && e.shiftKey && e.key.toLowerCase() === 'z') ||
        (isCmdOrCtrl && e.key.toLowerCase() === 'y')
      ) {
        e.preventDefault();
        handleRedo();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleUndo, handleRedo, isReadOnly, toolMode]);

  // Cleanup pending debounce timer on unmount
  useEffect(() => {
    return () => {
      if (textDebounceTimerRef.current) {
        clearTimeout(textDebounceTimerRef.current);
      }
    };
  }, []);

  // Setup Canvas Layer over Paper Page
  const setupCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    const paper = paperContainerRef.current;
    if (!canvas || !paper) return;

    const rect = paper.getBoundingClientRect();
    const width = Math.floor(rect.width);
    const height = Math.floor(Math.max(950, paper.scrollHeight || 0, paper.offsetHeight || 0));

    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const latest = noteRef.current;
    if (initializedNoteIdRef.current !== latest.id) {
      const targetNoteId = latest.id;
      initializedNoteIdRef.current = targetNoteId;
      historyStackRef.current = [];
      historyIndexRef.current = -1;

      const createInitialSnapshot = (canvasData: ImageData | null) => {
        if (initializedNoteIdRef.current !== targetNoteId) return;
        const initialSnapshot: HistorySnapshot = {
          title: latest.title,
          content: latest.content,
          tasks: latest.tasks || [],
          canvasData,
        };
        historyStackRef.current = [initialSnapshot];
        historyIndexRef.current = 0;
        updateUndoRedoState();
      };

      if (latest.drawings && latest.drawings.length > 0 && latest.drawings[0].dataUrl) {
        const img = new Image();
        img.onload = () => {
          if (initializedNoteIdRef.current !== targetNoteId) return;
          ctx.clearRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0);
          const initialData = ctx.getImageData(0, 0, width, height);
          createInitialSnapshot(initialData);
        };
        img.src = latest.drawings[0].dataUrl;
      } else {
        ctx.clearRect(0, 0, width, height);
        const initialData = ctx.getImageData(0, 0, width, height);
        createInitialSnapshot(initialData);
      }
    } else if (
      historyIndexRef.current >= 0 &&
      historyStackRef.current[historyIndexRef.current] &&
      historyStackRef.current[historyIndexRef.current].canvasData
    ) {
      ctx.putImageData(historyStackRef.current[historyIndexRef.current].canvasData!, 0, 0);
    }
  }, [note.id, updateUndoRedoState]);

  useEffect(() => {
    setupCanvas();
    const paper = paperContainerRef.current;
    if (!paper) return;

    const observer = new ResizeObserver(() => {
      setupCanvas();
    });
    observer.observe(paper);

    window.addEventListener('resize', setupCanvas);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', setupCanvas);
    };
  }, [setupCanvas]);

  // Pointer drawing handlers for S-Pen / Mouse
  const getCanvasCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scale = zoomScale / 100;
    return {
      x: (e.clientX - rect.left) / scale,
      y: (e.clientY - rect.top) / scale,
    };
  };

  const startPointerDraw = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (toolMode === 'text' || isReadOnly) return;
    e.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    canvas.setPointerCapture(e.pointerId);
    setIsDrawing(true);

    const { x, y } = getCanvasCoords(e);

    // If selection eraser OR lasso tool mode
    if ((toolMode === 'eraser' && eraserMode === 'selection') || toolMode === 'lasso') {
      canvasSnapshotRef.current = ctx.getImageData(0, 0, canvas.width, canvas.height);
      setSelectionStart({ x, y });
      setSelectionCurrent({ x, y });
      return;
    }

    // 螢光筆模式：使用離屏畫布繪製 100% 實心筆跡，避免重疊加深；再以統一固定透明度投影到主畫布
    if (toolMode === 'highlighter') {
      canvasSnapshotRef.current = ctx.getImageData(0, 0, canvas.width, canvas.height);
      if (!tempCanvasRef.current) {
        tempCanvasRef.current = document.createElement('canvas');
      }
      tempCanvasRef.current.width = canvas.width;
      tempCanvasRef.current.height = canvas.height;
      const tempCtx = tempCanvasRef.current.getContext('2d');
      if (tempCtx) {
        tempCtx.clearRect(0, 0, canvas.width, canvas.height);
        tempCtx.beginPath();
        tempCtx.moveTo(x, y);
        tempCtx.lineCap = 'round';
        tempCtx.lineJoin = 'round';
        tempCtx.strokeStyle = highlighterColor; // 離屏使用 100% 實心顏色，重疊處自動完美融為一體！
        tempCtx.lineWidth = highlighterWidth;
      }
      return;
    }

    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (toolMode === 'eraser') {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.lineWidth = eraserWidth;
    } else {
      ctx.globalCompositeOperation = 'source-over';
      ctx.strokeStyle = penColor;
      ctx.lineWidth = penWidth;
    }
  };

  const movePointerDraw = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawing || toolMode === 'text' || isReadOnly) return;
    e.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const { x, y } = getCanvasCoords(e);

    // Selection eraser or lasso mode
    if ((toolMode === 'eraser' && eraserMode === 'selection') || toolMode === 'lasso') {
      if (!canvasSnapshotRef.current || !selectionStart) return;
      setSelectionCurrent({ x, y });

      // Restore clean canvas state before rendering box preview
      ctx.putImageData(canvasSnapshotRef.current, 0, 0);

      // Draw dashed selection rectangle preview
      ctx.save();
      ctx.setLineDash([6, 6]);
      ctx.strokeStyle = '#0381FE';
      ctx.lineWidth = 2;
      ctx.fillStyle = 'rgba(3, 129, 254, 0.15)';

      const minX = Math.min(selectionStart.x, x);
      const minY = Math.min(selectionStart.y, y);
      const width = Math.abs(x - selectionStart.x);
      const height = Math.abs(y - selectionStart.y);

      ctx.fillRect(minX, minY, width, height);
      ctx.strokeRect(minX, minY, width, height);
      ctx.restore();
      return;
    }

    if (toolMode === 'highlighter') {
      if (!tempCanvasRef.current || !canvasSnapshotRef.current) return;
      const tempCtx = tempCanvasRef.current.getContext('2d');
      if (!tempCtx) return;

      // 在離屏畫布上繪製連續實心線段
      tempCtx.lineTo(x, y);
      tempCtx.stroke();

      // 先把主畫布還原回繪製前的乾淨狀態
      ctx.putImageData(canvasSnapshotRef.current, 0, 0);

      // 以統一 30% 透明度整塊貼回主畫布，保證整條筆跡完全均勻透明、絕對不重疊變深
      ctx.save();
      ctx.globalAlpha = 0.3;
      ctx.drawImage(tempCanvasRef.current, 0, 0);
      ctx.restore();
      return;
    }

    ctx.lineTo(x, y);
    ctx.stroke();
  };

  const stopPointerDraw = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawing) return;
    const canvas = canvasRef.current;
    if (canvas && canvas.hasPointerCapture(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId);
    }
    setIsDrawing(false);

    if (canvas) {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        if (toolMode === 'highlighter') {
          if (tempCanvasRef.current && canvasSnapshotRef.current) {
            // 結束時固化均勻半透明筆跡
            ctx.putImageData(canvasSnapshotRef.current, 0, 0);
            ctx.save();
            ctx.globalAlpha = 0.3;
            ctx.drawImage(tempCanvasRef.current, 0, 0);
            ctx.restore();
          }
          canvasSnapshotRef.current = null;
        } else if ((toolMode === 'eraser' && eraserMode === 'selection') || toolMode === 'lasso') {
          if (canvasSnapshotRef.current && selectionStart && selectionCurrent) {
            // First restore clean canvas without dashed preview
            ctx.putImageData(canvasSnapshotRef.current, 0, 0);

            const minX = Math.min(selectionStart.x, selectionCurrent.x);
            const minY = Math.min(selectionStart.y, selectionCurrent.y);
            const width = Math.abs(selectionCurrent.x - selectionStart.x);
            const height = Math.abs(selectionCurrent.y - selectionStart.y);

            // Erase selected area if valid size
            if (width > 2 && height > 2) {
              ctx.clearRect(minX, minY, width, height);
            }
          }
          canvasSnapshotRef.current = null;
          setSelectionStart(null);
          setSelectionCurrent(null);
        }
      }
    }

    saveCanvasState();
  };

  // PDF File Upload Handler
  const handlePDFUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      const reader = new FileReader();
      reader.onload = (event) => {
        const base64 = event.target?.result as string;
        const pdfAttachment: PdfAttachment = {
          id: 'pdf-' + Date.now(),
          name: file.name,
          dataUrl: base64,
          sizeBytes: file.size,
          createdAt: new Date().toISOString(),
        };
        const updatedPdfs = [...(note.pdfAttachments || []), pdfAttachment];
        handleFieldChange({ pdfAttachments: updatedPdfs });
      };
      reader.readAsDataURL(file);
      setIsInsertMenuOpen(false);
    }
  };

  // Image Insert Upload Handler
  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      processImageFile(e.target.files[0]);
    }
  };

  const processImageFile = (file: File) => {
    // Check if it's an image
    if (!file.type.startsWith('image/')) return;
    
    const reader = new FileReader();
      reader.onload = (event) => {
        const imgUrl = event.target?.result as string;
        const newImgId = 'img-' + Date.now();
        const newImg: ImageAttachment = {
          id: newImgId,
          name: file.name,
          dataUrl: imgUrl,
          createdAt: new Date().toISOString(),
        };
        const currentImages = noteRef.current.images || [];
        const updatedImages = [...currentImages, newImg];
        
        handleFieldChange({ images: updatedImages });

        if (editor) {
          editor.chain().focus().setImage({ src: imgUrl, alt: file.name, title: newImgId }).run();
        }
      };
      reader.readAsDataURL(file);
      setIsInsertMenuOpen(false);
  };

  const handleDeleteImage = (id: string) => {
    const latest = noteRef.current;
    if (!latest.images) return;
    const targetImg = latest.images.find((img) => img.id === id);
    const remainingImages = latest.images.filter((img) => img.id !== id);

    // 同步清理 HTML 中的 <img>，避免 prepareHtmlForEditor 再次自動補回或殘留
    const div = document.createElement('div');
    div.innerHTML = latest.content || '';
    div.querySelectorAll('img').forEach((el) => {
      const src = el.getAttribute('src');
      const title = el.getAttribute('title');
      if (
        title === id ||
        src === id ||
        (targetImg && src === targetImg.dataUrl)
      ) {
        el.remove();
      }
    });
    const cleanedContent = div.innerHTML;

    if (editor) {
      editor.commands.setContent(cleanedContent, { emitUpdate: false });
    }
    handleFieldChange({ images: remainingImages, content: cleanedContent });
  };

  const handleDeletePDF = (id: string) => {
    if (note.pdfAttachments) {
      handleFieldChange({ pdfAttachments: note.pdfAttachments.filter((pdf) => pdf.id !== id) });
    }
  };

  // Audio Recording handler
  const handleAddAudio = (rec: AudioRecording) => {
    handleFieldChange({ audioRecordings: [...note.audioRecordings, rec] });
  };

  const handleDeleteAudio = (id: string) => {
    handleFieldChange({ audioRecordings: note.audioRecordings.filter(a => a.id !== id) });
  };

  // Export note to text / json
  const handleExportText = () => {
    const textData = `標題: ${note.title}\n建立時間: ${new Date(note.createdAt).toLocaleString()}\n\n${note.content}`;
    const blob = new Blob([textData], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${note.title || 'Note'}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Paper styling class helper
  const paperBgClass =
    note.paperStyle === 'dark'
      ? 'bg-[#18181A] text-white border-[#333338]' // Always dark paper
      : note.paperStyle === 'lines'
      ? 'bg-white dark:bg-[#222225] text-slate-900 dark:text-white border-slate-300 dark:border-[#333338] bg-[linear-gradient(to_bottom,#e2e8f0_1px,transparent_1px)] dark:bg-[linear-gradient(to_bottom,#333338_1px,transparent_1px)] bg-[size:100%_28px]'
      : note.paperStyle === 'grid'
      ? 'bg-white dark:bg-[#222225] text-slate-900 dark:text-white border-slate-300 dark:border-[#333338] bg-[linear-gradient(to_right,#e2e8f0_1px,transparent_1px),linear-gradient(to_bottom,#e2e8f0_1px,transparent_1px)] dark:bg-[linear-gradient(to_right,#333338_1px,transparent_1px),linear-gradient(to_bottom,#333338_1px,transparent_1px)] bg-[size:20px_20px]'
      : 'bg-white dark:bg-[#222225] text-slate-900 dark:text-white border-slate-300 dark:border-[#333338] shadow-2xl'; // Default white paper in light mode, dark gray in dark mode

  return (
    <div className="fixed inset-0 z-50 bg-[#F8F9FA] dark:bg-[#0B0B0C] flex flex-col overflow-hidden select-none">
      {/* Hidden inputs for PDF & Images */}
      <input ref={fileInputRef} type="file" accept="application/pdf" onChange={handlePDFUpload} className="hidden" />
      <input ref={imageInputRef} type="file" accept="image/*" onChange={handleImageUpload} className="hidden" />

      {/* Top Header Bar - Samsung Notes PC Header */}
      <header className="h-14 px-4 bg-white dark:bg-[#1F1F22] border-b border-slate-200 dark:border-[#2C2C30] flex items-center justify-between shrink-0 text-slate-900 dark:text-white z-40">
        {/* Left: Back Button & Title */}
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => {
              if (editor) {
                const html = editor.getHTML();
                handleFieldChange({ content: html });
              }
              onBackToGallery();
            }}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-200 dark:bg-[#2C2C30] hover:bg-slate-200 dark:bg-[#38383F] text-xs font-bold text-slate-900 dark:text-white transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>返回圖庫</span>
          </button>

          <input
            type="text"
            value={note.title}
            disabled={isReadOnly}
            onChange={(e) => handleFieldChange({ title: e.target.value })}
            placeholder="請輸入筆記標題..."
            className="text-base font-bold bg-transparent text-slate-900 dark:text-white placeholder-slate-500 focus:outline-none truncate max-w-xs sm:max-w-md"
          />

          {/* Interactive Folder Selection Dropdown */}
          <div className="relative inline-block">
            <button
              type="button"
              disabled={isReadOnly}
              onClick={() => setIsFolderMenuOpen(!isFolderMenuOpen)}
              className="inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1 rounded-full bg-slate-200 dark:bg-[#2E2E33] hover:bg-slate-200 dark:bg-[#38383F] text-slate-200 hover:text-slate-900 dark:text-white transition-all cursor-pointer border border-[#3A3A42] focus:outline-none disabled:opacity-60 disabled:cursor-not-allowed"
              title="變更資料夾"
            >
              <Folder className="w-3.5 h-3.5 text-[#0381FE]" />
              <span>{note.folder || '未分類'}</span>
              <ChevronDown className="w-3 h-3 text-slate-400" />
            </button>

            {isFolderMenuOpen && (
              <div className="absolute left-0 top-9 w-52 bg-white dark:bg-[#1F1F22] border border-slate-300 dark:border-[#333338] rounded-2xl p-2 shadow-2xl z-50 text-xs animate-in fade-in duration-150">
                <div className="text-[11px] font-bold text-slate-500 dark:text-[#A0A0A0] px-2.5 py-1.5 flex items-center justify-between border-b border-slate-200 dark:border-[#2C2C30] mb-1">
                  <span>選擇資料夾</span>
                  <button
                    type="button"
                    onClick={() => setIsFolderMenuOpen(false)}
                    className="text-slate-500 dark:text-[#A0A0A0] hover:text-slate-900 dark:text-white p-0.5 rounded-lg hover:bg-slate-200 dark:bg-[#2C2C30]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="max-h-48 overflow-y-auto space-y-0.5 py-1 scrollbar-thin">
                  {availableFolders.map((fName) => {
                    const isSelected = (note.folder || '未分類') === fName;
                    return (
                      <button
                        key={fName}
                        type="button"
                        onClick={() => {
                          handleFieldChange({ folder: fName });
                          setIsFolderMenuOpen(false);
                          setIsAddingFolder(false);
                        }}
                        className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-xl transition-colors text-left ${
                          isSelected
                            ? 'bg-[#0381FE]/20 text-[#0381FE] font-bold'
                            : 'text-slate-300 hover:bg-slate-200 dark:bg-[#2C2C30] hover:text-slate-900 dark:text-white'
                        }`}
                      >
                        <div className="flex items-center gap-2 truncate">
                          <Folder className={`w-3.5 h-3.5 ${isSelected ? 'text-[#0381FE]' : 'text-slate-400'}`} />
                          <span className="truncate">{fName}</span>
                        </div>
                        {isSelected && <Check className="w-3.5 h-3.5 text-[#0381FE] shrink-0" />}
                      </button>
                    );
                  })}
                </div>

                {/* Add New Folder inside Menu */}
                <div className="pt-1 mt-1 border-t border-slate-200 dark:border-[#2C2C30]">
                  {!isAddingFolder ? (
                    <button
                      type="button"
                      onClick={() => setIsAddingFolder(true)}
                      className="w-full flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[#0381FE] hover:bg-[#0381FE]/10 font-semibold transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>新增資料夾...</span>
                    </button>
                  ) : (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const trimmed = newFolderNameInput.trim();
                        if (trimmed) {
                          if (onCreateFolder) {
                            onCreateFolder(trimmed);
                          }
                          handleFieldChange({ folder: trimmed });
                          setNewFolderNameInput('');
                          setIsAddingFolder(false);
                          setIsFolderMenuOpen(false);
                        }
                      }}
                      className="flex items-center gap-1 px-1 py-1"
                    >
                      <input
                        type="text"
                        autoFocus
                        value={newFolderNameInput}
                        onChange={(e) => setNewFolderNameInput(e.target.value)}
                        placeholder="資料夾名稱"
                        className="w-full bg-slate-50 dark:bg-[#121214] border border-slate-300 dark:border-[#333338] rounded-lg px-2 py-1 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-[#0381FE]"
                      />
                      <button
                        type="submit"
                        className="px-2 py-1 bg-[#0381FE] text-white text-xs font-bold rounded-lg shrink-0"
                      >
                        確定
                      </button>
                    </form>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right Header Actions */}
        <div className="flex items-center gap-2">
          {/* Read/Edit Mode Toggle (🔒 閱讀模式 / ✍️ 編輯模式) */}
          <button
            type="button"
            onClick={() => setIsReadOnly(!isReadOnly)}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
              isReadOnly
                ? 'bg-amber-500/20 text-amber-400 border border-amber-500/40'
                : 'bg-[#0381FE]/20 text-[#0381FE] border border-[#0381FE]/40'
            }`}
          >
            {isReadOnly ? <Eye className="w-3.5 h-3.5" /> : <Edit3 className="w-3.5 h-3.5" />}
            <span>{isReadOnly ? '閱讀模式' : '編輯模式'}</span>
          </button>

          {/* Insert (+ 插入) Dropdown */}
          {!isReadOnly && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setIsInsertMenuOpen(!isInsertMenuOpen)}
                className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-200 dark:bg-[#2C2C30] hover:bg-slate-200 dark:bg-[#38383F] text-xs font-bold text-slate-900 dark:text-white transition-colors"
              >
                <Plus className="w-4 h-4 text-[#0381FE]" />
                <span>插入</span>
              </button>

              {isInsertMenuOpen && (
                <div className="absolute right-0 top-10 w-48 bg-white dark:bg-[#1F1F22] border border-slate-300 dark:border-[#333338] rounded-2xl p-2 shadow-2xl z-50 text-xs space-y-1">
                  <button
                    onClick={() => imageInputRef.current?.click()}
                    className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-slate-200 hover:bg-slate-200 dark:bg-[#2C2C30] hover:text-slate-900 dark:text-white"
                  >
                    <ImageIcon className="w-4 h-4 text-blue-400" />
                    插入圖片
                  </button>
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-slate-200 hover:bg-slate-200 dark:bg-[#2C2C30] hover:text-slate-900 dark:text-white"
                  >
                    <FileUp className="w-4 h-4 text-rose-400" />
                    插入 PDF 文件
                  </button>
                  <button
                    onClick={() => {
                      setToolMode('pen');
                      setIsInsertMenuOpen(false);
                    }}
                    className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-slate-200 hover:bg-slate-200 dark:bg-[#2C2C30] hover:text-slate-900 dark:text-white"
                  >
                    <PenTool className="w-4 h-4 text-purple-400" />
                    手寫 / S-Pen 畫布
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Download Text */}
          <button
            type="button"
            onClick={handleExportText}
            className="p-2 rounded-xl text-slate-500 dark:text-[#A0A0A0] hover:text-slate-900 dark:text-white hover:bg-slate-200 dark:bg-[#2C2C30] transition-colors"
            title="匯出筆記內文 (.txt)"
          >
            <Download className="w-4 h-4" />
          </button>

          {/* Delete */}
          <button
            type="button"
            onClick={() => setIsDeleteModalOpen(true)}
            className="p-2 rounded-xl text-slate-400 hover:text-rose-400 hover:bg-slate-200 dark:bg-[#2C2C30] transition-colors"
            title="移至回收桶"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main Editing Stage */}
      <div className="flex-1 relative overflow-auto bg-[#F8F9FA] dark:bg-[#0B0B0C] flex justify-center items-start p-6 no-scrollbar">
        {/* Central Vertical Paper Sheet Canvas Container */}
        <div
          ref={paperContainerRef}
          style={{ transform: `scale(${zoomScale / 100})`, transformOrigin: 'top center' }}
          className={`relative w-full max-w-4xl min-h-[950px] h-auto rounded-3xl p-8 md:p-12 shadow-2xl transition-transform duration-200 flex flex-col ${paperBgClass}`}
        >
          {/* Paper Canvas Interaction Layer for S-Pen */}
          <canvas
            ref={canvasRef}
            onPointerDown={startPointerDraw}
            onPointerMove={movePointerDraw}
            onPointerUp={stopPointerDraw}
            onPointerCancel={stopPointerDraw}
            className={`absolute inset-0 z-20 rounded-3xl ${
              toolMode !== 'text' && !isReadOnly ? 'cursor-crosshair pointer-events-auto' : 'pointer-events-none'
            }`}
          />

          {/* Paper Content Layer */}
          <div className="relative z-10 space-y-6 w-full h-auto">
            {/* Tag Pills */}
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <Tag className="w-3.5 h-3.5 text-slate-400" />
              {note.tags.map((t) => (
                <span key={t} className="px-2.5 py-0.5 rounded-full bg-slate-200 dark:bg-[#2E2E33] text-slate-200 border border-slate-300 dark:border-[#3A3A40] font-semibold">
                  #{t}
                </span>
              ))}
            </div>

            {/* Note Rich Content Editor / Preview */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (!isReadOnly && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                  processImageFile(e.dataTransfer.files[0]);
                }
              }}
            >
              <EditorContent editor={editor} />
            </div>

            {/* Inserted Images Viewer List (Only in Edit mode if we want to clean it up, but let's keep it in Edit Mode) */}
            {note.images && note.images.length > 0 && !isReadOnly && (
              <div className="space-y-3 pt-4 border-t border-slate-300 dark:border-[#333338]">
                <h4 className="text-xs font-bold text-[#0381FE] flex items-center gap-1.5">
                  <ImageIcon className="w-4 h-4" />
                  已插入圖片 ({note.images.length})
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {note.images.map((img) => (
                    <div
                      key={img.id}
                      className="group relative rounded-2xl bg-white dark:bg-[#1A1A1D] border border-slate-300 dark:border-[#333338] p-3 flex flex-col items-center"
                    >
                      {!isReadOnly && (
                        <button
                          type="button"
                          onClick={() => handleDeleteImage(img.id)}
                          className="absolute top-2 right-2 p-1.5 rounded-xl bg-black/60 text-slate-300 hover:text-rose-400 hover:bg-black transition-colors z-30"
                          title="刪除圖片"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <img
                        src={img.dataUrl}
                        alt={img.name}
                        className="max-h-64 object-contain rounded-xl border border-slate-300 dark:border-[#333338] mb-2"
                      />
                      <span className="text-[11px] font-semibold text-slate-300 truncate max-w-full">
                        {img.name}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* PDF Attachments Viewer List */}
            {note.pdfAttachments && note.pdfAttachments.length > 0 && (
              <div className="space-y-3 pt-4 border-t border-slate-300 dark:border-[#333338]">
                <h4 className="text-xs font-bold text-rose-500 flex items-center gap-1.5">
                  <FileUp className="w-4 h-4" />
                  已附加 PDF 文件 ({note.pdfAttachments.length})
                </h4>
                {note.pdfAttachments.map((pdf) => {
                  const isPreviewed = previewPdfIds.has(pdf.id);
                  return (
                    <div key={pdf.id} className="p-4 rounded-2xl bg-white dark:bg-[#1A1A1D] border border-slate-300 dark:border-[#333338] flex flex-col gap-2">
                      <div className="flex items-center justify-between text-xs font-bold text-slate-200">
                        <span className="truncate max-w-[200px] sm:max-w-xs">{pdf.name}</span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              const newSet = new Set(previewPdfIds);
                              if (isPreviewed) newSet.delete(pdf.id);
                              else newSet.add(pdf.id);
                              setPreviewPdfIds(newSet);
                            }}
                            className="px-3 py-1.5 rounded-xl bg-slate-200 dark:bg-[#2C2C30] hover:bg-slate-300 dark:hover:bg-[#38383F] text-slate-700 dark:text-slate-300 transition-colors flex items-center gap-1"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span className="hidden sm:inline">{isPreviewed ? '收起預覽' : '展開預覽'}</span>
                          </button>
                          <a href={pdf.dataUrl} download={pdf.name} className="px-3 py-1.5 rounded-xl bg-rose-500 hover:bg-rose-400 text-white transition-colors flex items-center gap-1">
                            <Download className="w-3.5 h-3.5" />
                            <span className="hidden sm:inline">下載</span>
                          </a>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              handleDeletePDF(pdf.id);
                            }}
                            className="px-3 py-1.5 rounded-xl bg-slate-200 dark:bg-[#2C2C30] hover:bg-rose-500 hover:text-white text-slate-500 dark:text-slate-400 transition-colors"
                            title="刪除 PDF"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                      {/* Embedded PDF iframe / viewer (Only show if previewed) */}
                      {isPreviewed && (
                        <div className="mt-2 w-full h-[600px] rounded-xl border border-slate-300 dark:border-[#333338] bg-white overflow-hidden animate-in fade-in duration-300">
                          <iframe src={`${pdf.dataUrl}#toolbar=0`} title={pdf.name} className="w-full h-full" />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Removed Voice Recorder from here */}
          </div>
        </div>
      </div>

      {/* Floating Zoom Controller (- 100% +) at Bottom Right */}
      <div className="fixed bottom-6 right-24 z-40 bg-white dark:bg-[#1F1F22]/90 backdrop-blur-md border border-slate-300 dark:border-[#333338] rounded-xl px-3 py-1.5 shadow-xl flex items-center gap-2 text-slate-900 dark:text-white text-xs font-bold">
        <button
          onClick={() => setZoomScale(Math.max(50, zoomScale - 10))}
          className="p-1 hover:bg-slate-200 dark:bg-[#2C2C30] rounded-md text-slate-300"
          title="縮小"
        >
          -
        </button>
        <span className="w-12 text-center text-[#0381FE]">{zoomScale}%</span>
        <button
          onClick={() => setZoomScale(Math.min(200, zoomScale + 10))}
          className="p-1 hover:bg-slate-200 dark:bg-[#2C2C30] rounded-md text-slate-300"
          title="放大"
        >
          +
        </button>
        <button
          onClick={() => setZoomScale(100)}
          className="text-[10px] text-slate-400 hover:text-slate-900 dark:text-white px-1.5 py-0.5 rounded bg-slate-200 dark:bg-[#2C2C30]"
        >
          重設
        </button>
      </div>

      {/* Right Floating Vertical Toolbar (S-Pen / Tools) */}
      {!isReadOnly && (
        <RightFloatingToolbar
          activeToolMode={toolMode}
          onSelectToolMode={setToolMode}
          penColor={penColor}
          onPenColorChange={setPenColor}
          penWidth={penWidth}
          onPenWidthChange={setPenWidth}
          highlighterColor={highlighterColor}
          onHighlighterColorChange={setHighlighterColor}
          highlighterWidth={highlighterWidth}
          onHighlighterWidthChange={setHighlighterWidth}
          eraserMode={eraserMode}
          onEraserModeChange={setEraserMode}
          eraserWidth={eraserWidth}
          onEraserWidthChange={setEraserWidth}
          canUndo={canUndo}
          canRedo={canRedo}
          onUndo={handleUndo}
          onRedo={handleRedo}
          todoNode={
            <div className="flex flex-col gap-3">
              <h4 className="text-xs font-bold text-slate-500 dark:text-[#A0A0A0] flex items-center gap-1.5">
                <CheckSquare className="w-4 h-4 text-[#0381FE]" />
                <span>待辦事項</span>
                <span className="text-[11px] font-normal text-slate-400">
                  ({(note.tasks || []).filter((t) => t.completed).length}/{(note.tasks || []).length})
                </span>
              </h4>

              {/* Task Items */}
              {note.tasks && note.tasks.length > 0 ? (
                <div className="space-y-1.5 max-h-[300px] overflow-y-auto no-scrollbar pr-1">
                  {note.tasks.map((task) => (
                    <div key={task.id} className="flex items-center justify-between gap-2 group py-1 border-b border-slate-200 dark:border-[#26262A] last:border-none">
                      <label className="flex items-center gap-2.5 text-xs font-medium cursor-pointer text-slate-200 flex-1 min-w-0">
                        <input
                          type="checkbox"
                          disabled={isReadOnly}
                          checked={task.completed}
                          onChange={() => {
                            const updated = note.tasks.map((t) => (t.id === task.id ? { ...t, completed: !t.completed } : t));
                            handleFieldChange({ tasks: updated });
                          }}
                          className="w-4 h-4 rounded border-[#3A3A42] text-[#0381FE] focus:ring-0 cursor-pointer accent-[#0381FE]"
                        />
                        <span className={`truncate text-sm ${task.completed ? 'line-through text-slate-500' : 'text-slate-200'}`}>
                          {task.text}
                        </span>
                      </label>
                      {!isReadOnly && (
                        <button
                          type="button"
                          onClick={() => handleDeleteTask(task.id)}
                          className="p-1 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-slate-200 dark:bg-[#2C2C30] transition-colors"
                          title="刪除待辦事項"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-xs text-slate-500 italic py-2 text-center">
                  尚無待辦事項
                </div>
              )}

              {/* Add Task Input Form */}
              {!isReadOnly && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleAddTask();
                  }}
                  className="flex items-center gap-2 pt-2 border-t border-slate-200 dark:border-[#26262A]"
                >
                  <input
                    type="text"
                    value={newTaskInput}
                    onChange={(e) => setNewTaskInput(e.target.value)}
                    placeholder="新增..."
                    className="flex-1 bg-slate-50 dark:bg-[#121214] border border-slate-300 dark:border-[#333338] rounded-xl px-3 py-1.5 text-xs text-slate-900 dark:text-white placeholder-slate-500 focus:outline-none focus:border-[#0381FE] transition-colors"
                  />
                  <button
                    type="submit"
                    disabled={!newTaskInput.trim()}
                    className="p-1.5 rounded-xl bg-[#0381FE] hover:bg-[#026AD4] disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-semibold flex items-center justify-center transition-colors shrink-0"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </form>
              )}
            </div>
          }
          voiceRecorderNode={
            <VoiceRecorder
              recordings={note.audioRecordings}
              onAddRecording={handleAddAudio}
              onDeleteRecording={handleDeleteAudio}
            />
          }
        />
      )}

      {/* Delete Note Confirmation Modal */}
      {isDeleteModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setIsDeleteModalOpen(false)}
        >
          <div
            className="bg-white dark:bg-[#1F1F22] border border-slate-200 dark:border-[#2C2C30] rounded-2xl p-6 max-w-sm w-full space-y-4 shadow-2xl animate-in fade-in duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2 text-rose-400 font-bold text-base">
              <Trash2 className="w-5 h-5" />
              <h3>移至回收桶</h3>
            </div>
            <p className="text-xs text-slate-500 dark:text-[#A0A0A0] leading-relaxed">
              確定要將「<span className="text-slate-900 dark:text-white font-semibold">{note.title || '無標題筆記'}</span>」移至回收桶嗎？
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setIsDeleteModalOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-slate-200 dark:bg-[#2C2C30] hover:bg-slate-200 dark:bg-[#38383F] text-slate-300 transition-colors"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => {
                  onDeleteNote(note.id);
                  setIsDeleteModalOpen(false);
                  onBackToGallery();
                }}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-500 text-white transition-colors"
              >
                確定刪除
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
