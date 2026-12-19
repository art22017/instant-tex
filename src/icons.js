import {
  createElement, ArrowLeft, ArrowRight, ChevronRight, ListTree, Folder, Command, FilePenLine, ArrowUp, ArrowDown, Sigma, Shapes, ChartSpline, GraduationCap, ListChecks, ArrowDownToLine, BookOpen, BotMessageSquare, Check, ChevronDown,
  CircleAlert, CircleHelp, CloudDownload, CodeXml, Columns2, Copy, Download, Expand, FileCode, FilePlus, FileText, FolderOpen, History, Image,
  Menu, MessageCircle, MessageSquarePlus, Minus, Moon, Palette, PanelTop, Paperclip, Pencil, Plus, Printer, RefreshCw, Save, SavePen, Search, Send,
  Settings, Sparkles, Square, Sun, TextCursor, TextCursorInput, Trash2, TriangleAlert, X,
} from 'lucide';

// A caret after typed text and two quieter segments of offered text.
const TextSuggestion = [
  ['path',{d:'M3 8h7m1-3v6m-8 5h14'}],
  ['path',{d:'M15 8h2m3 0h1',opacity:.67}],
];

// Upright hammer silhouette for the local PDF build action.
const Build = [
  ['path',{d:'M3 4h3v1.5h2.5V4H15c3.5 0 6 2 6 6l-4.25-2.2H14V10H9V8H6v1.5H3z'}],
  ['path',{d:'M10 10v10a1 1 0 0 0 1 1h1a1 1 0 0 0 1-1V10'}],
];

const icons = {
  build:Build,back:ArrowLeft,forward:ArrowRight,right:ChevronRight,
  appMenu:Menu, typeset:FileText, new:FilePlus, open:FolderOpen, save:Save, saveAs:SavePen, export:Download, cloudDownload:CloudDownload, print:Printer,
  image:Image, attachment:Paperclip, copy:Copy, pdf:FileText, help:CircleHelp, example:FileCode, minus:Minus,
  plus:Plus, expand:Expand, close:X, ai:Sparkles, aiChat:BotMessageSquare, send:Send, stop:Square,
  settings:Settings, appearance:Palette, error:CircleAlert, warning:TriangleAlert, moon:Moon, sun:Sun, history:History,
  chat:MessageSquarePlus, assistant:MessageCircle, trash:Trash2, check:Check, edit:Pencil, search:Search,
  read:BookOpen, write:TextCursorInput, bodyJump:ArrowDownToLine, inlineCursor:TextCursor, textSuggestion:TextSuggestion, chevron:ChevronDown, window:PanelTop, windowMaximize:Square,
  windowRestore:Copy, refresh:RefreshCw, localCompletion:CodeXml,
  layoutWrite:CodeXml, layoutSplit:Columns2, layoutRead:FileText,
  problems:CircleAlert,project:Folder,structure:ListTree,commands:Command,up:ArrowUp,down:ArrowDown,
  empty:FilePenLine,basic:ListChecks,fragment:CodeXml,analysis:Sigma,geometry:Shapes,lab:ChartSpline,discrete:GraduationCap,
};

export function iconElement(name, owner=document) {
  const svg=createElement(Object.hasOwn(icons,name) ? icons[name] : CircleHelp,{
    width:18,height:18,'stroke-width':1.8,'aria-hidden':'true',focusable:'false',class:'lucide lucide-'+name,
  });
  return svg.ownerDocument === owner ? svg : owner.importNode(svg,true);
}

export function icon(name) {return iconElement(name).outerHTML;}

export function mountIcons(root=document) {
  root.querySelectorAll('[data-icon]').forEach(el=>el.replaceChildren(iconElement(el.dataset.icon,el.ownerDocument)));
}
