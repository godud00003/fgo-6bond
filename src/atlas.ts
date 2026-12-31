import { API } from '../scripts/transform.mjs';

const RETRIES = 2;


export async function download(path: string, retry: (message: string) => void, auxiliary = false) {
  const timeout = path.startsWith('export/') ? 120_000 : 15_000;
  for (let attempt = 0; ; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    let transient = true;
    let delay = 1000 * 2 ** attempt;
    try {
      const res = await fetch(API + path, { signal: controller.signal, cache: auxiliary || path.startsWith('nice/JP/quest/') ? 'default' : 'no-store' });
      if (res.ok) return await res.json();
      void res.body?.cancel().catch(() => {});
      // Atlas에 등록되지 않은 보조 항목은 기존처럼 건너뛴다.
      if (auxiliary && res.status === 404) return undefined;
      transient = res.status === 408 || res.status === 429 || res.status >= 500;
      const wait = res.headers.get('Retry-After');
      if (wait) {
        const ms = /^\d+$/.test(wait) ? Number(wait) * 1000 : Date.parse(wait) - Date.now();
        if (ms > 60_000) transient = false;
        else if (ms > delay) delay = ms;
      }
      throw new Error('HTTP ' + res.status);
    } catch (error) {
      const reason = controller.signal.aborted ? `${timeout / 1000}초 시간 초과` : error instanceof TypeError ? 'Atlas 서버에서 응답을 받지 못했습니다' : error instanceof Error ? error.message : String(error);
      if (!transient || attempt >= RETRIES) throw new Error(`${path} — ${reason}`);
      retry(`${path} 재시도 ${attempt + 1}/${RETRIES} (${reason})`);
    } finally {
      clearTimeout(timer);
    }
    await new Promise(resolve => setTimeout(resolve, delay));
  }
}
