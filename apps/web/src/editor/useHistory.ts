import { useCallback, useEffect, useRef, useState } from 'react';
import { sameDoc, type Doc } from './useEditorDoc';

/**
 * Undo / redo over whole-document snapshots. The document is ~35 scalar fields, so snapshots are
 * smaller and simpler than patches (Immer was considered and rejected: one more dependency for no gain).
 * Rapid edits (typing, dragging a slider) are merged into one step after 500 ms of quiet.
 */
export function useHistory(doc: Doc, setDoc: (d: Doc) => void, resetKey: string) {
  const [, tick] = useState(0);
  const st = useRef({ past: [] as Doc[], future: [] as Doc[], committed: doc });

  // a new baseline (design opened or saved) starts a fresh history
  useEffect(() => {
    st.current = { past: [], future: [], committed: doc };
    tick((n) => n + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);

  useEffect(() => {
    const s = st.current;
    if (sameDoc(doc, s.committed)) return;
    const t = setTimeout(() => {
      s.past.push(s.committed);
      if (s.past.length > 100) s.past.shift();
      s.committed = doc;
      s.future = [];
      tick((n) => n + 1);
    }, 500);
    return () => clearTimeout(t);
  }, [doc]);

  const flush = useCallback((): void => {
    const s = st.current;
    if (!sameDoc(doc, s.committed)) {
      s.past.push(s.committed);
      s.committed = doc;
      s.future = [];
    }
  }, [doc]);

  const undo = useCallback((): void => {
    flush();
    const s = st.current;
    const prev = s.past.pop();
    if (!prev) return;
    s.future.push(s.committed);
    s.committed = prev;
    setDoc(prev);
    tick((n) => n + 1);
  }, [flush, setDoc]);

  const redo = useCallback((): void => {
    const s = st.current;
    const next = s.future.pop();
    if (!next) return;
    s.past.push(s.committed);
    s.committed = next;
    setDoc(next);
    tick((n) => n + 1);
  }, [setDoc]);

  const s = st.current;
  return { undo, redo, canUndo: s.past.length > 0 || !sameDoc(doc, s.committed), canRedo: s.future.length > 0 };
}
