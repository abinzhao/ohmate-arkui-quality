import { REPORT_SCRIPTS } from '../report-scripts.js';

export const REPORT_READY = 'quallens:report-ready';
const readyScript = `addEventListener("DOMContentLoaded", () => parent.postMessage("${REPORT_READY}", "*"), { once: true });`;
const readySource = "'sha256-nu5IoBuAZL0S2XEzKQOV+9Oal1AKC2BcNh2+sLusuac='";

/** 报告只在无同源权限的 iframe 内运行。先移除会导航到宿主或外部页面的入口。 */
export function sandboxReportHtml(html: string): string {
  const parsed = document.implementation.createHTMLDocument();
  parsed.documentElement.innerHTML = html;
  for (const element of parsed.querySelectorAll(
    'base,link,iframe,frame,frameset,object,embed,portal,fencedframe,template,noscript,foreignObject,animate,set,animateMotion,animateTransform',
  )) element.remove();
  for (const element of parsed.querySelectorAll('meta[http-equiv]')) {
    // 保留文件声明的更严格 CSP，但不允许 refresh 等导航指令。
    if (element.getAttribute('http-equiv')?.toLowerCase() !== 'content-security-policy') element.remove();
  }
  for (const element of parsed.querySelectorAll('*')) {
    for (const attribute of [...element.attributes]) {
      const name = attribute.localName.toLowerCase();
      const tag = element.localName.toLowerCase();
      if (['src', 'href'].includes(name)) {
        const image = (tag === 'img' && name === 'src') || (tag === 'image' && name === 'href');
        const inline = image && /^data:image\/(?:png|jpeg|webp);base64,/i.test(attribute.value);
        const symbol = tag === 'use' && name === 'href' && /^#[\w:.-]+$/.test(attribute.value);
        if (!inline && !symbol) element.removeAttributeNode(attribute);
      } else if (name.startsWith('on') || ['action', 'formaction', 'srcset', 'ping', 'srcdoc', 'poster'].includes(name)) {
        element.removeAttributeNode(attribute);
      }
    }
  }
  const policy = parsed.createElement('meta');
  policy.httpEquiv = 'Content-Security-Policy';
  policy.content = `default-src 'none'; script-src ${REPORT_SCRIPTS} ${readySource}; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'`;
  const ready = parsed.createElement('script');
  ready.textContent = readyScript;
  // 先设固定策略，再声明加载确认脚本；文件自己的 CSP 继续限制其余内容。
  parsed.head.prepend(policy, ready);
  return '<!doctype html>' + parsed.documentElement.outerHTML;
}
