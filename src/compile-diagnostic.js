// Advice is selected from the real compiler output, never a source preflight.
const missingDocument=/(?:^|\n)(?:(?:error:|TeX error:|Ошибка TeX:)[^\n]{0,180}\s*)?!?\s*LaTeX Error:\s*Missing\s+\\begin\s*\{\s*document\s*\}/i;
const supportFile=String.raw`[A-Za-z0-9][A-Za-z0-9._+-]{0,94}\.(?:sty|cls|clo|bst|enc|def|fd|tfm)`;
const missingTeXFile=new RegExp(String.raw`LaTeX Error:\s*File\s+['\u0060"‘](${supportFile})['\u0060"’]\s+not found\b`,'i');
const missingEngineFile=new RegExp(String.raw`^(?:error|warning):\s*(?:failed to open input file|could not find input file)\s+['\u0060"](${supportFile})['\u0060"]`,'im');
const missingBundle=/failed to open input file\s+["']tectonic-format-latex\.tex|bundle isn't cached/i;
const instantPrint='On Windows, choose Main menu → Export Instant preview → Print preview to PDF to print without compiling.';

export function formatCompileFailure(error,allowDownloads=false,{engineName='Tectonic',packageDownloads=true}={}){
  const text=error instanceof Error?error.message:String(error);
  if(packageDownloads&&!allowDownloads&&text.startsWith('Offline TeX bundle:')){
    const title=text.slice('Offline TeX bundle:'.length).trim().replace(/^./,c=>c.toUpperCase());
    const canFetch=/^(The base TeX bundle is not cached|The cached bundle cannot be read safely)\./.test(title);
    return {
      title:title.replace('In PDF options, allow package downloads for one build','Choose “Compile with downloads…” for one build'),
      toast:canFetch?'Local TeX packages are unavailable. Use Compile with downloads… in the export menu.':'The local TeX bundle could not be opened. Open PDF build details.',
      needsPackages:canFetch,journal:text,
    };
  }
  if(missingDocument.test(text))return {
    title:String.raw`LaTeX could not find \begin{document}. Start with Blank document and paste your text into the body, or add \documentclass, \begin{document} and \end{document} to this file. Your source is unchanged. ${instantPrint}`,
    toast:'A full build needs a LaTeX document. Open PDF build details.',
    journal:text,
  };
  if(packageDownloads&&!allowDownloads&&missingBundle.test(text))return {
    title:'The base TeX bundle is not cached. Choose “Compile with downloads…” to try one build with network access.',
    toast:'TeX packages are missing from the cache. Use Compile with downloads… in the export menu.',
    needsPackages:true,
    journal:text,
  };
  const packageName=(missingTeXFile.exec(text)||missingEngineFile.exec(text))?.[1];
  if(packageName){
    if(!packageDownloads)return {
      title:`Missing ${packageName}. Install it in your local TeX distribution for ${engineName}, or add the file to this document.`,
      toast:`Missing ${packageName}. ${engineName} uses local packages only.`,
      needsPackages:false,journal:text,
    };
    return {
      title:allowDownloads
        ? `Could not find ${packageName} with downloads enabled. Check the package name or add the local file. ${instantPrint}`
        : `Missing ${packageName}. For a standard TeX package, choose “Compile with downloads…” for one build. ${instantPrint}`,
      toast:allowDownloads?`Missing ${packageName}. Open PDF build details.`:`Missing ${packageName}. Use Compile with downloads… in the export menu.`,
      needsPackages:!allowDownloads,
      journal:text,
    };
  }
  const separator=text.indexOf('\n');
  return {title:separator<0?text:text.slice(0,separator),toast:'Build failed. Open PDF build details.',journal:separator<0?'':text.slice(separator+1)};
}
