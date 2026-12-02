// 구글 로그인으로 기기 간 자동 동기화(Firebase Auth + Firestore).
// 계정마다 문서 하나(users/{uid})에 내 서번트·인연 예장·조건을 JSON 문자열로 저장한다.
import { useEffect, useMemo, useRef, useState } from 'react';

// Firebase 콘솔 → 프로젝트 설정 → 내 앱(웹)의 firebaseConfig 값. 비밀 값이 아니다(접근은 보안 규칙이 막는다).
// 비어 있으면 동기화 기능은 화면에 나타나지 않는다.
export const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyC9WN8Qip0r6WH9Cout8439KH6gyZ-A4oo',
  authDomain: 'fgo-bond.firebaseapp.com',
  projectId: 'fgo-bond',
  appId: '1:746277656037:web:2c13e1b0a0cf66d40fcb0c',
};

/** 설정이 들어 있고 웹 주소로 열었을 때만 쓸 수 있다(파일을 직접 연 경우 구글 로그인이 되지 않는다) */
export const syncAvailable = !!FIREBASE_CONFIG.apiKey && /^https?:$/.test(location.protocol);

export interface CloudUser { uid: string; name: string }
interface Remote { json: string; updatedAt: number }
interface Cloud {
  signIn(): Promise<void>;
  signOut(): Promise<void>;
  onUser(cb: (u: CloudUser | null) => void): () => void;
  /** 서버에 문서가 없으면 null */
  watch(uid: string, cb: (r: Remote | null) => void, onErr: (e: Error) => void): () => void;
  save(uid: string, r: Remote): Promise<void>;
}

// Firebase SDK는 크기가 커서 동기화를 쓸 수 있을 때만 따로 받아 온다
async function loadCloud(): Promise<Cloud> {
  const [{ initializeApp }, A, F] = await Promise.all([import('firebase/app'), import('firebase/auth'), import('firebase/firestore')]);
  const app = initializeApp(FIREBASE_CONFIG);
  const auth = A.getAuth(app);
  const db = F.getFirestore(app);
  const ref = (uid: string) => F.doc(db, 'users', uid);
  return {
    signIn: async () => { await A.signInWithPopup(auth, new A.GoogleAuthProvider()); },
    signOut: () => A.signOut(auth),
    onUser: (cb) => A.onAuthStateChanged(auth, (u) => cb(u ? { uid: u.uid, name: u.displayName || u.email || '구글 계정' } : null)),
    watch: (uid, cb, onErr) => F.onSnapshot(ref(uid), { includeMetadataChanges: true }, (snap) => {
      if (snap.metadata.hasPendingWrites) return; // 내가 방금 쓴 내용
      // 오프라인이면 "문서 없음"으로 보인다. 그것을 믿고 올리면 서버 내용을 덮어쓰게 된다.
      if (snap.metadata.fromCache) return;
      const d = snap.data();
      cb(snap.exists() && typeof d?.json === 'string' ? { json: d.json, updatedAt: Number(d.updatedAt) || 0 } : null);
    }, onErr),
    save: (uid, r) => F.setDoc(ref(uid), r),
  };
}

// 이 기기가 마지막으로 서버와 맞춘 상태. hash가 지금 내용과 다르면 아직 올리지 못한 수정이 있다는 뜻이다.
interface Meta { uid: string; hash: string; editedAt: number }
const META_KEY = 'fgo-bond.sync';
const readMeta = (): Meta | null => { try { return JSON.parse(localStorage.getItem(META_KEY) || 'null'); } catch { return null; } };
const writeMeta = (m: Meta | null) => {
  try { if (m) localStorage.setItem(META_KEY, JSON.stringify(m)); else localStorage.removeItem(META_KEY); } catch { /* 무시 */ }
};
function hash(s: string): string {
  let a = 0x811c9dc5, b = 5381;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 16777619); b = (Math.imul(b, 33) + c) | 0; }
  return `${s.length}.${a >>> 0}.${b >>> 0}`;
}
const clock = () => new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });

export interface SyncState {
  /** Firebase를 불러와 로그인 상태를 확인했는가 */
  ready: boolean;
  user: CloudUser | null;
  status: string;
  signIn: () => void;
  signOut: () => void;
}

/**
 * local: 동기화할 내용 전체. hasLocal: 이 기기에 지킬 만한 내용이 있는가(처음 연결할 때 물어볼지 결정).
 * apply: 서버에서 받은 내용을 화면 상태에 넣는다. isBlank: 받은 내용이 사실상 비어 있는가.
 */
export function useCloudSync<T>(local: T, hasLocal: boolean, apply: (v: T) => void, isBlank: (v: T) => boolean): SyncState {
  const [cloud, setCloud] = useState<Cloud | null>(null);
  const [ready, setReady] = useState(false);
  const [user, setUser] = useState<CloudUser | null>(null);
  const [status, setStatus] = useState('');
  const json = useMemo(() => JSON.stringify(local), [local]);
  const live = useRef({ json, hasLocal, apply, isBlank });
  live.current = { json, hasLocal, apply, isBlank };
  /** 서버와 맞춘(또는 올리는 중인) 내용. null이면 서버의 첫 응답을 아직 받지 못했다. */
  const synced = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const mounted = useRef(false);

  useEffect(() => {
    if (!syncAvailable) return;
    let off = () => {};
    let dead = false;
    loadCloud().then((c) => {
      if (dead) return;
      setCloud(c);
      off = c.onUser((u) => { setUser(u); setReady(true); });
    }).catch(() => setStatus('동기화 기능을 불러오지 못했습니다.'));
    return () => { dead = true; off(); };
  }, []);

  const push = (c: Cloud, uid: string, body: string) => {
    synced.current = body;
    const at = readMeta()?.uid === uid ? readMeta()!.editedAt || Date.now() : Date.now();
    setStatus('저장하는 중…');
    c.save(uid, { json: body, updatedAt: at }).then(() => {
      // 그 사이에 또 고쳤으면 그 수정이 따로 올라간다
      if (synced.current === body) { writeMeta({ uid, hash: hash(body), editedAt: at }); setStatus(`동기화됨 ${clock()}`); }
    }).catch((e: Error) => setStatus(`저장하지 못했습니다: ${e.message}`));
  };

  useEffect(() => {
    if (!cloud || !user) return;
    const uid = user.uid;
    synced.current = null;
    setStatus('계정 데이터를 확인하는 중…');
    const take = (r: Remote) => {
      let v: T;
      try { v = JSON.parse(r.json); } catch { setStatus('계정에 저장된 데이터를 읽지 못했습니다.'); return; }
      clearTimeout(timer.current);
      synced.current = r.json;
      writeMeta({ uid, hash: hash(r.json), editedAt: r.updatedAt });
      live.current.apply(v);
      setStatus(`동기화됨 ${clock()}`);
    };
    const off = cloud.watch(uid, (r) => {
      const cur = live.current.json;
      const first = synced.current === null;
      if (!r) { if (first) push(cloud, uid, cur); return; }
      if (r.json === cur) {
        synced.current = cur;
        writeMeta({ uid, hash: hash(cur), editedAt: r.updatedAt });
        setStatus(`동기화됨 ${clock()}`);
        return;
      }
      if (!first) { if (r.json !== synced.current) take(r); return; }
      const meta = readMeta();
      if (meta?.uid === uid) {
        // 연결했던 기기: 올리지 못한 수정이 서버 것보다 나중이면 이 기기 것을, 아니면 서버 것을 쓴다
        if (hash(cur) !== meta.hash && meta.editedAt > r.updatedAt) push(cloud, uid, cur); else take(r);
        return;
      }
      // 처음 연결하는 기기: 양쪽에 다른 내용이 있으면 어느 쪽을 남길지 묻는다
      if (!live.current.hasLocal) { take(r); return; }
      // 계정 쪽이 비어 있으면(빈 기기에서 먼저 로그인한 경우) 물을 것 없이 이 기기 것을 올린다
      let blank = false;
      try { blank = live.current.isBlank(JSON.parse(r.json)); } catch { /* 읽지 못하면 묻는다 */ }
      if (blank) { push(cloud, uid, cur); return; }
      if (confirm('이 구글 계정에 저장된 데이터가 있습니다.\n계정의 데이터를 이 기기로 가져올까요? (이 기기에 입력한 내용은 지워집니다)')) take(r);
      else if (confirm('그러면 이 기기의 내용을 계정에 올릴까요? (계정에 저장된 데이터는 지워집니다)')) push(cloud, uid, cur);
      else void cloud.signOut();
    }, (e) => setStatus(`동기화하지 못했습니다: ${e.message}`));
    return () => { off(); clearTimeout(timer.current); synced.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cloud, user?.uid]);

  // 이 기기에서 고친 내용을 잠시 모았다가 올린다
  useEffect(() => {
    if (!mounted.current) { mounted.current = true; return; }
    const meta = readMeta();
    // 로그인 확인이나 서버 응답보다 먼저 고친 것도 "이 기기의 수정"으로 남긴다
    if (meta && hash(json) !== meta.hash) writeMeta({ ...meta, editedAt: Date.now() });
    if (!cloud || !user || synced.current === null || json === synced.current) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => push(cloud, user.uid, json), 1500);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [json]);

  return {
    ready, user, status,
    signIn: () => {
      if (!cloud) return;
      setStatus('');
      cloud.signIn().catch((e: { code?: string; message?: string }) => {
        if (e.code === 'auth/popup-closed-by-user' || e.code === 'auth/cancelled-popup-request') return;
        setStatus(e.code === 'auth/popup-blocked' ? '로그인 창이 막혔습니다. 팝업을 허용한 뒤 다시 눌러 주세요.'
          : `로그인하지 못했습니다(${e.code ?? e.message}). 카카오톡 같은 앱 안의 브라우저에서는 구글 로그인이 되지 않으니 Chrome이나 Safari로 열어 주세요.`);
      });
    },
    signOut: () => {
      if (!cloud) return;
      clearTimeout(timer.current);
      writeMeta(null);
      setStatus('');
      void cloud.signOut();
    },
  };
}
