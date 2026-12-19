import {iconElement} from './icons.js';

// Self-contained starter documents. No institutional affiliation or official forms.
const russianArticle = options => String.raw`\documentclass[${options}]{article}
\usepackage{iftex}
\ifPDFTeX
  \usepackage[T2A]{fontenc}
  \usepackage[utf8]{inputenc}
\else
  \usepackage{fontspec}
  \IfFontExistsTF{CMU Serif}{\setmainfont{CMU Serif}}{
    \IfFontExistsTF{Times New Roman}{\setmainfont{Times New Roman}}{
      \IfFontExistsTF{Liberation Serif}{\setmainfont{Liberation Serif}}{\setmainfont{DejaVu Serif}}}}
\fi
\usepackage[russian]{babel}`;
const preamble = String.raw`${russianArticle('12pt,a4paper')}
\usepackage{amsmath,amssymb,graphicx,booktabs}
\usepackage[margin=2.3cm]{geometry}`;
const doc = (body, extra = '') => `${preamble}${extra ? '\n'+extra : ''}\n\n\\begin{document}\n\n${body}\n\n\\end{document}\n`;
// A true blank document: type directly into the body, then build it as-is.
const beginBody = '\\begin{document}\n';
export function completeArticle(body='') {
  const prefix = `${russianArticle('12pt')}\n\\usepackage{amsmath}\n\n${beginBody}`;
  return {text:`${prefix}${body}\n\\end{document}\n`,anchor:prefix.length};
}
const basicBody = String.raw`\section{Задача}

Условие задачи.

\subsection{Решение}

\begin{gather*}
{} % Введите формулу
\end{gather*}

\textbf{Ответ.}`;
const formulaSlot = text => text.indexOf('{} % Введите формулу') + 1;
// A fresh workspace starts with a blank article. Teaching content is always opt-in.
const initialDraft = completeArticle();
export const documentTemplate = initialDraft.text;
export const startPosition = initialDraft.anchor;
const extendedTask = doc(basicBody,String.raw`\usepackage{mathtools,xcolor,enumitem,microtype,hyperref}`);

function starter(id, title, description, body, focus) {
  const text = doc(body);
  return {id, title, description, text, anchor: Math.max(0, text.indexOf(focus))};
}
export const templates = [
  {id:'empty', title:'Blank document', name:'Untitled.tex', description:'Complete LaTeX article, ready to write', ...completeArticle()},
  {id:'basic', title:'Problem set', description:'Statement, solution, and answer. PDF may need extra packages.', text:extendedTask, anchor:formulaSlot(extendedTask)},
  starter('analysis','Calculus','An ε–δ example with a proof',String.raw`\section{Предел функции в точке}

\subsection{Определение}
Число $A$ называется пределом $f$ при $x\to a$, если для каждого $\varepsilon>0$ найдётся $\delta>0$, такое что для всех $x$ из области определения
\[
0<|x-a|<\delta \quad\Longrightarrow\quad |f(x)-A|<\varepsilon.
\]

\subsection{Пример и доказательство}
Найдём предел $f(x)=2x-1$ в точке $a=2$. Ожидаем $A=3$. Пусть $\varepsilon>0$. Возьмём $\delta=\varepsilon/2$. Тогда
\[
|f(x)-3|=2|x-2|<2\delta=\varepsilon.
\]

\subsection{Самостоятельно}
Подберите $\delta$ для $f(x)=3x+2$ в точке $a=-1$.`,'Предел функции'),
  starter('geometry','Analytic geometry','Tangent, curvature, and osculating plane',String.raw`\section{Локальная геометрия кривой}

\textbf{Дано.} $\vec r(t)=(t,t^2,t^3)$, рассматриваем $t_0=0$. Найти касательную, кривизну и соприкасающуюся плоскость.

\subsection{Производные}
\begin{align*}
\vec r\,'(t)&=(1,2t,3t^2),\\
\vec r\,''(t)&=(0,2,6t).
\end{align*}

\subsection{Направления и ответ}
В начале координат касательная направлена вдоль $(1,0,0)$; её уравнение $(x,y,z)=(s,0,0)$. Нормаль к соприкасающейся плоскости равна $\vec r\,'(0)\times\vec r\,''(0)=(0,0,2)$, поэтому плоскость задаётся $z=0$. Кривизна:
\[
\kappa(0)=\frac{|\vec r\,'(0)\times\vec r\,''(0)|}{|\vec r\,'(0)|^3}=2.
\]

\subsection{Самостоятельно}
Повторите вычисления для $\vec r(t)=(t,2t^2,t^3)$ при $t_0=0$.`,'Локальная геометрия'),
  starter('lab','Physics lab','Measurements, results table, and uncertainty',String.raw`\section{Измерение периода колебаний}

\textbf{Автор и группа:} впишите перед сдачей. Все числа ниже учебные, замените их своими измерениями.

\subsection{Цель и метод}
Измеряем время $t_i$ для $N=10$ полных колебаний, начиная и заканчивая отсчёт при одинаковой фазе. Оценка периода: $T=\bar t/N$.

\subsection{Измерения}
\begin{table}[h]
\centering
\begin{tabular}{cc}
\toprule
Серия & Время десяти колебаний, с \\
\midrule
1 & 15,2 \\
2 & 15,4 \\
3 & 15,3 \\
\bottomrule
\end{tabular}
\caption{Синтетический пример, шаг отсчёта 0,1 с.}
\label{tab:period}
\end{table}

\subsection{Обработка}
Для $n=3$ серий среднее время равно $15{,}3$ с, период $T=1{,}530$ с. Для иллюстрации примем независимые вклады разброса серий и округления показания с шагом $d=0{,}1$ с:
\begin{align*}
u_A(T)&=\frac1N\sqrt{\frac{\sum_{i=1}^n (t_i-\bar t)^2}{n(n-1)}},\\
u_B(T)&=\frac{d}{N\sqrt{12}},\qquad u(T)=\sqrt{u_A^2(T)+u_B^2(T)}.
\end{align*}

\subsection{Вывод}
В этом примере $T=(1{,}530\pm0{,}006)$ с, указана стандартная неопределённость. Объясните, подходит ли модель для ваших приборов и влияет ли реакция наблюдателя.`,'Измерение периода'),
  starter('discrete','Discrete mathematics','A worked induction proof',String.raw`\section{Сумма с весами}

\textbf{Условие.} Докажите при $n\ge 1$, что
\[
\sum_{k=1}^{n} k2^{k-1}=1+(n-1)2^n.
\]

\subsection{База и предположение}
При $n=1$ обе части равны $1$. Пусть формула верна для некоторого $n\ge 1$.

\subsection{Переход}
Выделим последнее слагаемое и применим предположение:
\begin{align*}
\sum_{k=1}^{n+1} k2^{k-1}
&=1+(n-1)2^n+(n+1)2^n \\
&=1+n2^{n+1}.
\end{align*}
Это требуемое равенство для $n+1$. Следовательно, оно верно для всех $n\ge 1$.

\subsection{Самопроверка}
Подставьте $n=3$ и отдельно сравните левую и правую части.`,'Сумма с весами'),
  {id:'fragment', title:'TeX fragment', name:'Untitled.tex', description:'Instant preview without a preamble', text:'', anchor:0}
];
export function mountTemplates(container, choose) {
  const groups={document:container.querySelector('[data-template-group="document"]'),study:container.querySelector('[data-template-group="study"]')};
  for(const list of Object.values(groups))list.replaceChildren();
  for(const t of templates){
    const item=document.createElement('li'),button=document.createElement('button');
    const title=document.createElement('strong'),desc=document.createElement('span');
    button.type='button';button.dataset.template=t.id;
    title.id=`template-${t.id}-title`;title.textContent=t.title;
    desc.id=`template-${t.id}-description`;desc.textContent=t.description;
    button.setAttribute('aria-labelledby',title.id+' '+desc.id);
    button.append(iconElement(t.id),title,desc);button.addEventListener('click',()=>choose(t));item.append(button);
    groups[t.id==='empty'||t.id==='fragment'?'document':'study'].append(item);
  }
}
