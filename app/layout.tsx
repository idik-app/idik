import Script from "next/script";
import "./globals.css";
import Providers from "./providers";

const THEME_BOOT = `(function(){try{var t=localStorage.getItem('theme');if(t==='light'||t==='dark')document.documentElement.classList.add(t);else document.documentElement.classList.add('dark');}catch(e){document.documentElement.classList.add('dark');}})();`;

const SECURITY_BOOT = `(function(){
  if(typeof window==='undefined')return;
  document.addEventListener('keydown',function(e){
    if(
      e.keyCode===123||
      (e.ctrlKey&&e.shiftKey&&(e.keyCode===73||e.keyCode===74||e.keyCode===67))||
      (e.ctrlKey&&(e.keyCode===85||e.keyCode===83))
    ){
      e.preventDefault();
      return false;
    }
  });
  function protect(){
    function check(){
      try{
        (function(){return false;}['constructor']('debugger')());
      }catch(_){}
    }
    setInterval(check,1500);
  }
  try{protect();}catch(_){}
})();`;

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="id" suppressHydrationWarning>
      <body suppressHydrationWarning>
        <Script
          id="idik-theme-boot"
          strategy="beforeInteractive"
          dangerouslySetInnerHTML={{ __html: THEME_BOOT }}
        />
        <Script
          id="idik-security-boot"
          strategy="beforeInteractive"
          dangerouslySetInnerHTML={{ __html: SECURITY_BOOT }}
        />
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
