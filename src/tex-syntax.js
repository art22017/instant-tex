import {StreamLanguage} from '@codemirror/language';
import {tags} from '@lezer/highlight';

// These are lexical roles, not a validity checker. A macro can be user-defined;
// unknown commands and unpaired math marks aren't proof of a compile error.
export const mathFenceTag=tags.special(tags.bracket);
export const headingCommandTag=tags.special(tags.heading);
export const mathSymbolTag=tags.special(tags.atom);
export const mathWordTag=tags.special(tags.variableName);
export const mathStyleTag=tags.special(tags.modifier);
export const mathOperationTag=tags.special(tags.operator);
export const macroDeclarationTag=tags.definition(tags.variableName);
const greek=/^\\(?:alpha|beta|gamma|delta|epsilon|varepsilon|zeta|eta|theta|vartheta|iota|kappa|lambda|mu|nu|xi|pi|varpi|rho|varrho|sigma|varsigma|tau|upsilon|phi|varphi|chi|psi|omega|Gamma|Delta|Theta|Lambda|Xi|Pi|Sigma|Upsilon|Phi|Psi|Omega|infty|partial|nabla|forall|exists|nexists)(?![A-Za-z])/;
const mathStyle=/^\\(?:mathrm|mathbf|mathsf|mathit|mathtt|mathcal|mathbb|mathfrak|boldsymbol|text|operatorname|displaystyle|textstyle)(?![A-Za-z])/;
const textArgument=/^\\(?:text|textnormal|textrm|textsf|texttt|mbox|operatorname|tag|label|ref|eqref)(?![A-Za-z])\*?/;
const heading=/^\\(?:part|chapter|section|subsection|subsubsection|paragraph|subparagraph|title)(?![A-Za-z])\*?/;
const mathEnvs=/^(?:equation|align|alignat|flalign|gather|multline|aligned|alignedat|gathered|split|cases|array|smallmatrix|[pbBvV]?matrix)\*?$/;
const literalEnvs=/^(?:verbatim\*?|Verbatim|lstlisting|minted)$/;
const fenceCloser={'$':'$','$$':'$$','\\(':'\\)','\\[':'\\]'};
export const tex=StreamLanguage.define({
  tokenTable:{mathFence:mathFenceTag,headingCommand:headingCommandTag,mathSymbol:mathSymbolTag,
    mathStyle:mathStyleTag,mathOperation:mathOperationTag,mathWord:mathWordTag,macroDeclaration:macroDeclarationTag},
  startState:()=>({environment:0,opening:false,closing:'',depth:0,literal:'',declaring:0,textArg:0}),
  blankLine(state){state.textArg=0;if(state.closing==='$'||state.closing==='\\)')state.closing='';},
  token(stream,state){
    if(state.literal){
      const literalClose=stream.sol()&&stream.match(/^\s*\\end\s*\{([A-Za-z][A-Za-z0-9*]*)\}/,false);
      if(!literalClose||literalClose[1]!==state.literal){stream.skipToEnd();return null;}
      state.literal='';
    }
    if(stream.match(/^%.*$/))return 'comment';
    // Text, label and displayed-operator arguments don't consist of math
    // variables. Resume ordinary math at the matching brace (escapes don't
    // change the depth). A new structural line also recovers a missing brace.
    if(stream.sol()&&state.textArg){
      const start=stream.string.trimStart();
      if(heading.test(start)){state.textArg=0;state.closing='';state.depth=0;}
      else if(/^\\end\s*\{/.test(start)||
        (state.closing&&start.split('%',1)[0].trimEnd()===state.closing))state.textArg=0;
    }
    if(state.textArg<0){
      if(stream.eatSpace())return null;
      state.textArg=0;
      if(stream.eat('{')){state.textArg=1;return 'bracket';}
    }else if(state.textArg){
      if(stream.eat('{')){state.textArg++;return 'bracket';}
      if(stream.eat('}')){state.textArg--;return 'bracket';}
      if(stream.match(/^\\(?:[A-Za-z]+\*?|.)/))return 'keyword';
      if(!stream.match(/^[^{}\\%]+/))stream.next();
      return null;
    }
    if(state.environment===1){
      if(stream.eatSpace())return null;
      state.environment=0;if(stream.match(/^\{/)){state.environment=2;return 'bracket';}
    }else if(state.environment===2){
      state.environment=0;
      const named=stream.match(/^[A-Za-z][A-Za-z0-9*:._-]*(?=\})/);
      if(named){const name=named[0];
        if(state.opening&&literalEnvs.test(name)){
          // Consume the closing brace before treating later lines literally.
          stream.eat('}');state.literal=name;
        }else if(mathEnvs.test(name)){
          state.depth=Math.max(0,state.depth+(state.opening?1:-1));
        }else if(!state.opening&&name==='document'){
          state.closing='';state.depth=0;
        }
        return 'typeName';
      }
    }
    if(state.declaring){
      if(stream.eatSpace())return null;
      if(state.declaring===1&&stream.eat('{')){state.declaring=2;return 'bracket';}
      state.declaring=0;
      if(stream.match(/^\\[A-Za-z@]+/))return 'macroDeclaration';
    }
    // Verbatim inline contents are literal, even if they contain $ or %.
    if(stream.match(/^\\verb\*?(?![A-Za-z])([^\s\r\n]).*?\1/))return null;
    const fence=stream.match(/^\$\$?|^\\[()[\]]/);
    if(fence){
      const mark=fence[0];
      if(state.closing===mark)state.closing='';
      else if(!state.closing&&fenceCloser[mark])state.closing=fenceCloser[mark];
      return 'mathFence';
    }
    if(stream.match(heading))return 'headingCommand';
    if(stream.match(/^\\(?:newcommand|renewcommand|providecommand)\*?(?![A-Za-z])/)){
      state.declaring=1;return 'keyword';
    }
    const environment=stream.match(/^\\(begin|end)(?![a-zA-Z])/);
    if(environment){state.environment=1;state.opening=environment[1]==='begin';return 'keyword';}
    const math=!!state.closing||state.depth>0;
    const text=math&&stream.match(textArgument);
    if(text){state.textArg=-1;return mathStyle.test(text[0])?'mathStyle':'keyword';}
    if(math&&stream.match(mathStyle))return 'mathStyle';
    if(math&&stream.match(greek))return 'mathSymbol';
    if(stream.match(/^\\(?:[a-zA-Z]+\*?|.)/))return 'keyword';
    if(math&&stream.match(/^[=+*/<>:|&^_-]/))return 'mathOperation';
    if(stream.match(/^[{}\[\]&^_]/))return 'bracket';
    if(stream.match(/^\d+(?:\.\d+)?/))return math?'number':null;
    if(math&&stream.match(/^\p{L}[\p{L}\p{M}]*/u))return 'mathWord';
    stream.next();return null;
  },
});
