import ArrowBack from '@mui/icons-material/ArrowBack';
import ContentCopy from '@mui/icons-material/ContentCopy';
import DeleteOutline from '@mui/icons-material/DeleteOutline';
import FileDownload from '@mui/icons-material/FileDownload';
import History from '@mui/icons-material/History';
import MoreVert from '@mui/icons-material/MoreVert';
import Redo from '@mui/icons-material/Redo';
import Save from '@mui/icons-material/Save';
import Undo from '@mui/icons-material/Undo';
import {
  Alert,
  Badge,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  IconButton,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Skeleton,
  Stack,
  Tab,
  Tabs,
  TextField,
  Tooltip,
  useMediaQuery,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { analyze, buildScene, evaluateDesign, hasErrors, sceneToSvg, technicalRows, type CraneInputs, type Issue, type ParseOutcome } from '@crane/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link as RouterLink, useBlocker, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, ApiProblem, type Design, type ExportFormat } from '../api/client';
import { AssumptionsPanel } from '../components/AssumptionsPanel';
import { CalcPanel } from '../components/CalcPanel';
import { ChecksPanel } from '../components/ChecksPanel';
import { DescribeCrane } from '../components/DescribeCrane';
import { DrawingViewer } from '../components/DrawingViewer';
import { InputsPanel, type FieldChip, type Patch } from '../components/InputsPanel';
import { IssueSummary } from '../components/IssueSummary';
import { useNotify } from '../components/Notify';
import { TechnicalPanel } from '../components/TechnicalPanel';
import { VersionsDialog } from '../components/VersionsDialog';
import { baselineFromDesign, clearDraft, loadDraft, newDoc, NEW_NAME, sameDoc, saveDraft, type Baseline, type Doc } from '../editor/useEditorDoc';
import { useHistory } from '../editor/useHistory';
import { downloadBlob, fileSlug, svgToPngBlob } from '../lib/export';
import { formatDate, useDebounced } from '../lib/hooks';

type TabId = 'inputs' | 'drawing' | 'checks' | 'dims' | 'data';
type Chips = Partial<Record<keyof CraneInputs, FieldChip>>;

const stripPrefix = (path: string): string => path.replace(/^inputs\./, '');
const today = (): string => new Date().toISOString().slice(0, 10);

/** Dimension (drawing) key -> the input that drives it, and back. Only inputs that are drawn as dimensions are linked. */
const DIM_TO_FIELD: Record<string, string> = {
  span: 'spanM', liftHeight: 'liftHeightM', wallClearance: 'wallClearanceMm', hookApproachL: 'hookApproachLeftMm', hookApproachR: 'hookApproachRightMm',
  railHeight: 'railHeightAboveFloorMm', pendantHeight: 'pendantHeightMm', trolleyWeight: 'trolleyWeightT', craneWeight: 'craneWeightT',
};
const FIELD_TO_DIM: Record<string, string> = Object.fromEntries(Object.entries(DIM_TO_FIELD).map(([d, f]) => [f, d]));

/** Fetches the design (or builds a blank one) and hands a stable baseline to the editor. */
export function EditorPage() {
  const { id } = useParams();
  const [search] = useSearchParams();
  const location = useLocation();
  const stateDesign = (location.state as { design?: Design } | null)?.design;

  const q = useQuery({
    queryKey: ['design', id],
    queryFn: () => api.getDesign(id as string),
    enabled: !!id,
    gcTime: 0,
    staleTime: Infinity,
    ...(stateDesign && stateDesign.id === id ? { initialData: { design: stateDesign, issues: [] as Issue[], checks: [] } } : {}),
  });

  if (id && q.isPending) {
    return (
      <Stack spacing={2} sx={{ p: 3 }} aria-busy="true" aria-label="Loading design">
        <Skeleton variant="rectangular" height={48} />
        <Skeleton variant="rectangular" height={420} />
      </Stack>
    );
  }
  if (id && q.isError) {
    const e = q.error;
    return (
      <Box sx={{ p: 3, maxWidth: 560 }}>
        <Alert severity="error" action={(e instanceof ApiProblem && e.status >= 500) || (e instanceof ApiProblem && e.status === 0) ? <Button color="inherit" onClick={() => void q.refetch()}>Retry</Button> : undefined}>
          {e instanceof ApiProblem ? (e.status === 404 ? 'That design does not exist (it may have been deleted).' : e.status === 403 ? 'That design belongs to another account.' : e.message) : 'Could not load the design.'}
        </Alert>
        <Button component={RouterLink} to="/" startIcon={<ArrowBack />} sx={{ mt: 2 }}>
          Back to my designs
        </Button>
      </Box>
    );
  }

  const baseline: Baseline = q.data ? baselineFromDesign(q.data.design) : { doc: newDoc(search.get('preset')), id: null, version: null, updatedAt: null };
  return <Editor key={id ?? 'new'} initial={baseline} />;
}

function Editor({ initial }: { initial: Baseline }) {
  const theme = useTheme();
  const wide = useMediaQuery(theme.breakpoints.up('lg'));
  const navigate = useNavigate();
  const notify = useNotify();
  const qc = useQueryClient();

  const [base, setBase] = useState<Baseline>(initial);
  const [doc, setDoc] = useState<Doc>(() => {
    const draft = loadDraft(initial.id);
    return draft && !sameDoc(draft, initial.doc) ? draft : initial.doc;
  });
  const restored = useRef(!sameDoc(doc, initial.doc));
  const [serverIssues, setServerIssues] = useState<Issue[]>([]);
  const [tab, setTab] = useState<TabId>('inputs');
  const [hovered, setHovered] = useState<string | null>(null);
  const [hoverField, setHoverField] = useState<string | null>(null);
  const [chips, setChips] = useState<Chips>({});
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [conflict, setConflict] = useState<Design | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [exportAnchor, setExportAnchor] = useState<HTMLElement | null>(null);
  const [moreAnchor, setMoreAnchor] = useState<HTMLElement | null>(null);
  const [leftW, setLeftW] = useState(430);

  const dirty = !sameDoc(doc, base.doc);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  // ---- undo / redo ----
  const history = useHistory(doc, setDoc, `${base.id}:${base.version}`);
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (!(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        e.preventDefault();
        history.undo();
      } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
        e.preventDefault();
        history.redo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [history]);

  // ---- unsaved-changes protection ----
  const blocker = useBlocker(() => dirtyRef.current);
  useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent): void => e.preventDefault();
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);
  useEffect(() => {
    if (dirty) saveDraft(base.id, doc);
    else clearDraft(base.id);
  }, [dirty, doc, base.id]);

  // ---- validation and live preview ----
  const analysis = useMemo(() => analyze(doc.inputs), [doc.inputs]);
  const issues = useMemo<Issue[]>(() => {
    const server = serverIssues.map((i) => ({ ...i, path: stripPrefix(i.path) }));
    const seen = new Set(server.map((i) => `${i.path}|${i.message}`));
    return [...server, ...analysis.issues.filter((i) => !seen.has(`${i.path}|${i.message}`))];
  }, [analysis.issues, serverIssues]);
  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;
  const nameError = doc.name.trim().length === 0 ? 'Give the design a name.' : doc.name.length > 120 ? 'Keep the name under 120 characters.' : null;

  const shownVersion = base.version === null ? 1 : dirty ? base.version + 1 : base.version;
  const live = useMemo(() => ({ inputs: doc.inputs, name: doc.name }), [doc.inputs, doc.name]);
  const debouncedDoc = useDebounced(live, 120);
  const preview = useMemo(() => {
    const a = analyze(debouncedDoc.inputs);
    if (!a.ok || !a.model) return null;
    const name = debouncedDoc.name.trim() || NEW_NAME;
    const scene = buildScene(a.model, { name, revision: shownVersion, date: today() });
    return { svg: sceneToSvg(scene), dims: a.model.dims, assumptions: a.model.assumptions, checks: evaluateDesign(a.model), rows: technicalRows(a.model) };
  }, [debouncedDoc, shownVersion]);
  const [lastGood, setLastGood] = useState(preview);
  useEffect(() => {
    if (preview) setLastGood(preview);
  }, [preview]);
  const shown = preview ?? lastGood;
  const stale = !analysis.ok || preview === null;

  // ---- editing ----
  const patch = useCallback((p: Patch) => {
    setServerIssues([]);
    setChips((c) => {
      const next = { ...c };
      for (const k of Object.keys(p)) delete next[k as keyof CraneInputs];
      return next;
    });
    setDoc((d) => ({ ...d, inputs: { ...d.inputs, ...p } }));
  }, []);

  const applyDescription = (o: ParseOutcome): void => {
    if (Object.keys(o.fields).length > 0) {
      setServerIssues([]);
      setDoc((d) => ({ ...d, inputs: { ...d.inputs, ...o.fields } }));
      const next: Chips = {};
      for (const f of o.fromText) next[f.field] = { kind: 'text', reason: `Read "${f.matched.trim()}" in your description.` };
      for (const a of o.assumed) next[a.field] = { kind: 'assumed', reason: a.reason };
      setChips((c) => ({ ...c, ...next }));
      setTab('inputs');
    }
    notify(o.message, Object.keys(o.fields).length ? 'success' : 'info');
  };

  const applySaved = useCallback(
    (d: Design) => {
      const b = baselineFromDesign(d);
      dirtyRef.current = false;
      clearDraft(base.id);
      clearDraft(d.id);
      setBase(b);
      setDoc(b.doc);
      setChips({});
      setServerIssues([]);
      qc.setQueryData(['design', d.id], { design: d, issues: [], checks: [] });
      void qc.invalidateQueries({ queryKey: ['designs'] });
    },
    [base.id, qc],
  );

  const handleSaveError = useCallback(
    (e: unknown, retry: () => void) => {
      if (e instanceof ApiProblem && e.status === 409 && e.code === 'version_conflict') {
        setConflict(e.body.current as Design);
      } else if (e instanceof ApiProblem && (e.status === 400 || e.status === 422)) {
        setServerIssues(e.issues);
        notify('The server rejected some inputs. See the highlighted fields.', 'error');
        setTab('inputs');
      } else if (e instanceof ApiProblem && e.status === 404) {
        notify('This design no longer exists on the server. Use "Save as copy" to keep your work.', 'error');
      } else {
        notify(e instanceof ApiProblem ? e.message : 'Could not save.', 'error', retry);
      }
    },
    [notify],
  );

  const create = useCallback(
    async (d: Doc, asCopy: boolean): Promise<void> => {
      const { design } = await api.createDesign({ name: d.name.trim(), notes: d.notes, inputs: d.inputs });
      applySaved(design);
      notify(asCopy ? `Saved a copy as "${design.name}".` : 'Saved as v1.', 'success');
      navigate(`/design/${design.id}`, { replace: true, state: { design } });
    },
    [applySaved, navigate, notify],
  );

  const save = useCallback(async (): Promise<void> => {
    if (nameError) {
      notify(nameError, 'warning');
      return;
    }
    if (hasErrors(analyze(doc.inputs).issues)) {
      notify('Fix the highlighted inputs before saving.', 'warning');
      setTab('inputs');
      return;
    }
    setSaving(true);
    try {
      if (base.id === null || base.version === null) {
        await create(doc, false);
      } else {
        const { design } = await api.updateDesign(base.id, { name: doc.name.trim(), notes: doc.notes, inputs: doc.inputs, expectedVersion: base.version });
        applySaved(design);
        notify(`Saved as v${design.version}.`, 'success');
      }
    } catch (e) {
      handleSaveError(e, () => void save());
    } finally {
      setSaving(false);
    }
  }, [applySaved, base.id, base.version, create, doc, handleSaveError, nameError, notify]);

  const saveAsCopy = useCallback(async (): Promise<void> => {
    if (nameError || hasErrors(analyze(doc.inputs).issues)) {
      notify('Fix the highlighted fields before saving a copy.', 'warning');
      return;
    }
    setSaving(true);
    try {
      await create({ ...doc, name: base.id ? `Copy of ${doc.name}`.slice(0, 120) : doc.name }, true);
    } catch (e) {
      handleSaveError(e, () => void saveAsCopy());
    } finally {
      setSaving(false);
    }
  }, [base.id, create, doc, handleSaveError, nameError, notify]);

  const resolveConflict = async (choice: 'overwrite' | 'theirs' | 'copy'): Promise<void> => {
    const theirs = conflict;
    if (!theirs) return;
    setConflict(null);
    if (choice === 'theirs') {
      applySaved(theirs);
      notify('Loaded the newer version from the server.', 'info');
      return;
    }
    setSaving(true);
    try {
      if (choice === 'overwrite') {
        const { design } = await api.updateDesign(theirs.id, { name: doc.name.trim(), notes: doc.notes, inputs: doc.inputs, expectedVersion: theirs.version, note: `Overwrote v${theirs.version}` });
        applySaved(design);
        notify(`Saved as v${design.version}. The other changes are still in the version history.`, 'success');
      } else {
        await create({ ...doc, name: `Copy of ${doc.name}`.slice(0, 120) }, true);
      }
    } catch (e) {
      handleSaveError(e, () => void resolveConflict(choice));
    } finally {
      setSaving(false);
    }
  };

  const restoreVersion = async (n: number): Promise<void> => {
    if (!base.id || base.version === null) return;
    setSaving(true);
    try {
      const { design } = await api.restoreVersion(base.id, n, base.version);
      applySaved(design);
      setVersionsOpen(false);
      notify(`Restored v${n} as v${design.version}.`, 'success');
    } catch (e) {
      if (e instanceof ApiProblem && e.status === 409) {
        setVersionsOpen(false);
        setConflict(e.body.current as Design);
      } else {
        notify(e instanceof ApiProblem ? e.message : 'Could not restore.', 'error', () => void restoreVersion(n));
      }
    } finally {
      setSaving(false);
    }
  };

  const remove = async (): Promise<void> => {
    if (!base.id) return;
    try {
      await api.deleteDesign(base.id);
      dirtyRef.current = false;
      clearDraft(base.id);
      void qc.invalidateQueries({ queryKey: ['designs'] });
      notify('Design deleted.', 'success');
      navigate('/');
    } catch (e) {
      notify(e instanceof ApiProblem ? e.message : 'Could not delete.', 'error', () => void remove());
    }
  };

  const exportAs = async (format: ExportFormat | 'png'): Promise<void> => {
    setExportAnchor(null);
    const a = analyze(doc.inputs);
    if (!a.ok || !a.model) {
      notify('Fix the highlighted inputs before exporting.', 'warning');
      return;
    }
    const name = doc.name.trim() || NEW_NAME;
    const file = `${fileSlug(name)}-v${shownVersion}`;
    setExporting(true);
    try {
      if (format === 'png') {
        const svg = sceneToSvg(buildScene(a.model, { name, revision: shownVersion, date: today() }), { standalone: true });
        downloadBlob(await svgToPngBlob(svg), `${file}.png`);
      } else {
        downloadBlob(await api.exportFile(format, { inputs: doc.inputs, name, version: shownVersion }), `${file}.${format}`);
      }
      notify(`Exported ${format.toUpperCase()}.`, 'success');
    } catch (e) {
      notify(e instanceof ApiProblem ? e.message : 'Export failed.', 'error', () => void exportAs(format));
    } finally {
      setExporting(false);
    }
  };

  // ---- hover linking: drawing / dimension list <-> input fields ----
  const onDimHover = useCallback((key: string | null): void => setHovered(key), []);
  const onFieldHover = useCallback((field: string | null): void => {
    setHoverField(field);
    setHovered(field ? (FIELD_TO_DIM[field] ?? null) : null);
  }, []);
  const linkedField = hovered ? (DIM_TO_FIELD[hovered] ?? null) : hoverField;
  const pickField = (field: string): void => {
    setTab('inputs');
    setTimeout(() => {
      const el = document.getElementById(`field-${field}`);
      el?.closest('.MuiAccordion-root')?.querySelector<HTMLElement>('[aria-expanded="false"]')?.click();
      setTimeout(() => {
        el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
        el?.querySelector<HTMLElement>('input, [role="combobox"]')?.focus({ preventScroll: true });
      }, 80);
    }, 50);
  };

  // ---- panels ----
  const inputsPanel = (
    <Stack spacing={2}>
      {restored.current && (
        <Alert severity="info" onClose={() => (restored.current = false)}>
          Restored your unsaved changes from earlier in this session.
        </Alert>
      )}
      <IssueSummary issues={issues} />
      <InputsPanel
        inputs={doc.inputs}
        issues={issues}
        notes={doc.notes}
        chips={chips}
        onChange={patch}
        onNotes={(notes) => setDoc((d) => ({ ...d, notes }))}
        onPreset={(inputs: CraneInputs, label) => {
          setServerIssues([]);
          setChips({});
          setDoc((d) => ({ ...d, inputs: { ...inputs }, name: base.id || d.name !== NEW_NAME ? d.name : label }));
        }}
        onFieldHover={onFieldHover}
        top={<DescribeCrane onApply={applyDescription} onError={(m) => notify(m, 'warning')} />}
      />
    </Stack>
  );
  const none = <Alert severity="info">Fix the inputs to see this.</Alert>;
  const checksPanel = shown ? <ChecksPanel checks={shown.checks} dimmed={stale} /> : none;
  const dimsPanel = shown ? <CalcPanel dims={shown.dims} hovered={hovered} onHover={onDimHover} dimmed={stale} /> : none;
  const dataPanel = shown ? (
    <Stack spacing={3}>
      <TechnicalPanel rows={shown.rows} onHoverField={(f) => setHoverField(f)} onPickField={pickField} dimmed={stale} />
      <AssumptionsPanel assumptions={shown.assumptions} dimmed={stale} />
    </Stack>
  ) : (
    none
  );
  const viewer = <DrawingViewer svg={shown?.svg ?? null} dims={shown?.dims ?? []} stale={stale} hovered={hovered} onHover={onDimHover} />;

  const badge = (label: string, count: number, color: 'error' | 'warning') => (count > 0 ? <Badge badgeContent={count} color={color} sx={{ '& .MuiBadge-badge': { right: -14, top: 10 } }}>{label}</Badge> : label);
  const inputsLabel = badge('Inputs', errorCount || warningCount, errorCount ? 'error' : 'warning');
  const failing = shown?.checks.filter((c) => c.status === 'warn' || c.status === 'fail').length ?? 0;
  const checksLabel = badge('Checks', failing, 'warning');
  const leftTab: TabId = tab === 'drawing' ? 'inputs' : tab;

  const toolbar = (
    <Stack direction="row" spacing={1} alignItems="center" className="no-print" sx={{ px: { xs: 1.5, md: 2 }, py: 1, borderBottom: 1, borderColor: 'divider', bgcolor: 'background.paper', flexWrap: 'wrap', rowGap: 1 }}>
      <IconButton component={RouterLink} to="/" aria-label="Back to my designs" size="small">
        <ArrowBack />
      </IconButton>
      <TextField
        variant="standard"
        value={doc.name}
        onChange={(e) => setDoc((d) => ({ ...d, name: e.target.value }))}
        placeholder={NEW_NAME}
        error={!!nameError}
        helperText={nameError}
        inputProps={{ 'aria-label': 'Design name', maxLength: 140, style: { fontSize: '1.1rem', fontWeight: 650 } }}
        sx={{ flex: '1 1 220px', minWidth: 160, maxWidth: 460 }}
      />
      {dirty ? (
        <Chip size="small" color="warning" variant="outlined" label="Unsaved changes" role="status" data-testid="dirty-chip" />
      ) : (
        <Chip size="small" variant="outlined" label={base.id ? `Saved v${base.version}${base.updatedAt ? ` · ${formatDate(base.updatedAt)}` : ''}` : 'Not saved yet'} data-testid="saved-chip" />
      )}
      <Tooltip title="Undo (Ctrl+Z)">
        <span>
          <IconButton size="small" aria-label="Undo" onClick={history.undo} disabled={!history.canUndo}>
            <Undo />
          </IconButton>
        </span>
      </Tooltip>
      <Tooltip title="Redo (Ctrl+Y)">
        <span>
          <IconButton size="small" aria-label="Redo" onClick={history.redo} disabled={!history.canRedo}>
            <Redo />
          </IconButton>
        </span>
      </Tooltip>
      <Box sx={{ flex: 1 }} />
      <Button variant="outlined" startIcon={<History />} onClick={() => setVersionsOpen(true)} data-testid="versions-button" disabled={!base.id}>
        Versions
      </Button>
      <Button variant="contained" startIcon={saving ? <CircularProgress size={16} color="inherit" /> : <Save />} onClick={() => void save()} disabled={saving || (!dirty && base.id !== null)} data-testid="save-button">
        {saving ? 'Saving…' : 'Save'}
      </Button>
      <Button variant="outlined" startIcon={exporting ? <CircularProgress size={16} /> : <FileDownload />} onClick={(e) => setExportAnchor(e.currentTarget)} disabled={exporting || errorCount > 0} aria-haspopup="menu" data-testid="export-button">
        Export
      </Button>
      <IconButton aria-label="More actions" onClick={(e) => setMoreAnchor(e.currentTarget)} size="small">
        <MoreVert />
      </IconButton>
      <Menu anchorEl={exportAnchor} open={!!exportAnchor} onClose={() => setExportAnchor(null)}>
        <MenuItem onClick={() => void exportAs('pdf')} data-testid="export-pdf"><ListItemText primary="PDF" secondary="A3 landscape, vector" /></MenuItem>
        <MenuItem onClick={() => void exportAs('svg')} data-testid="export-svg"><ListItemText primary="SVG" secondary="Scalable vector" /></MenuItem>
        <MenuItem onClick={() => void exportAs('dxf')} data-testid="export-dxf"><ListItemText primary="DXF" secondary="Opens in CAD (sheet size)" /></MenuItem>
        <MenuItem onClick={() => void exportAs('png')} data-testid="export-png"><ListItemText primary="PNG" secondary="Image, 2480 × 1754 px" /></MenuItem>
      </Menu>
      <Menu anchorEl={moreAnchor} open={!!moreAnchor} onClose={() => setMoreAnchor(null)}>
        <MenuItem onClick={() => { setMoreAnchor(null); void saveAsCopy(); }} data-testid="save-copy">
          <ListItemIcon><ContentCopy fontSize="small" /></ListItemIcon>
          <ListItemText>Save as copy</ListItemText>
        </MenuItem>
        <MenuItem disabled={!base.id} onClick={() => { setMoreAnchor(null); setConfirmDelete(true); }} sx={{ color: 'error.main' }} data-testid="delete-design">
          <ListItemIcon><DeleteOutline fontSize="small" color="error" /></ListItemIcon>
          <ListItemText>Delete…</ListItemText>
        </MenuItem>
      </Menu>
    </Stack>
  );

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', flex: { xs: 1, lg: 'none' }, minHeight: 0, height: { lg: 'calc(100dvh - 48px)' } }}>
      {linkedField && /^\w+$/.test(linkedField) && (
        <style>{`#field-${linkedField}{outline:2px solid #d97706;outline-offset:4px;border-radius:3px;background:rgba(217,119,6,.08)}`}</style>
      )}
      {toolbar}

      {wide ? (
        <Box sx={{ display: 'flex', flex: 1, minHeight: 0 }}>
          <Box sx={{ width: leftW, flexShrink: 0, display: 'flex', flexDirection: 'column', minHeight: 0, bgcolor: 'background.default' }} className="no-print">
            <Tabs value={leftTab} onChange={(_e, v: TabId) => setTab(v)} variant="fullWidth" aria-label="Design panels" sx={{ borderBottom: 1, borderColor: 'divider', bgcolor: 'background.paper' }}>
              <Tab value="inputs" label={inputsLabel} id="tab-inputs" aria-controls="panel-inputs" />
              <Tab value="checks" label={checksLabel} id="tab-checks" aria-controls="panel-checks" />
              <Tab value="dims" label="Dimensions" id="tab-dims" aria-controls="panel-dims" />
              <Tab value="data" label="Data" id="tab-data" aria-controls="panel-data" />
            </Tabs>
            <Box role="tabpanel" id={`panel-${leftTab}`} aria-labelledby={`tab-${leftTab}`} sx={{ flex: 1, overflowY: 'auto', p: 2 }}>
              {leftTab === 'checks' ? checksPanel : leftTab === 'dims' ? dimsPanel : leftTab === 'data' ? dataPanel : inputsPanel}
            </Box>
          </Box>
          <ResizeHandle width={leftW} onChange={setLeftW} />
          <Box sx={{ flex: 1, minWidth: 0 }}>{viewer}</Box>
        </Box>
      ) : (
        <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
          <Tabs value={tab} onChange={(_e, v: TabId) => setTab(v)} variant="scrollable" scrollButtons="auto" aria-label="Design panels" className="no-print" sx={{ borderBottom: 1, borderColor: 'divider', bgcolor: 'background.paper' }}>
            <Tab value="inputs" label={inputsLabel} id="tab-inputs" aria-controls="panel-inputs" />
            <Tab value="drawing" label="Drawing" id="tab-drawing" aria-controls="panel-drawing" />
            <Tab value="checks" label={checksLabel} id="tab-checks" aria-controls="panel-checks" />
            <Tab value="dims" label="Dims" id="tab-dims" aria-controls="panel-dims" />
            <Tab value="data" label="Data" id="tab-data" aria-controls="panel-data" />
          </Tabs>
          <Box role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} sx={{ flex: 1, minHeight: 0, overflowY: tab === 'drawing' ? 'hidden' : 'auto', p: tab === 'drawing' ? 0 : 2, display: 'flex', flexDirection: 'column' }}>
            {tab === 'inputs' && inputsPanel}
            {tab === 'drawing' && <Box sx={{ flex: 1, minHeight: 420 }}>{viewer}</Box>}
            {tab === 'checks' && checksPanel}
            {tab === 'dims' && dimsPanel}
            {tab === 'data' && dataPanel}
          </Box>
        </Box>
      )}

      <VersionsDialog open={versionsOpen} designId={base.id} currentVersion={base.version} dirty={dirty} busy={saving} onClose={() => setVersionsOpen(false)} onRestore={(n) => void restoreVersion(n)} />

      {/* leaving with unsaved changes */}
      <Dialog open={blocker.state === 'blocked'} aria-labelledby="leave-title">
        <DialogTitle id="leave-title">Leave without saving?</DialogTitle>
        <DialogContent>
          <DialogContentText>You have unsaved changes to "{doc.name}". If you leave now they will be lost.</DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => blocker.state === 'blocked' && blocker.reset()}>Stay and keep editing</Button>
          <Button
            color="error"
            onClick={() => {
              clearDraft(base.id);
              dirtyRef.current = false;
              if (blocker.state === 'blocked') blocker.proceed();
            }}
          >
            Discard changes
          </Button>
        </DialogActions>
      </Dialog>

      {/* someone (or another tab) saved a newer version */}
      <Dialog open={!!conflict} aria-labelledby="conflict-title">
        <DialogTitle id="conflict-title">This design was changed elsewhere</DialogTitle>
        <DialogContent>
          <DialogContentText>
            Version {conflict?.version} was saved{conflict ? ` on ${formatDate(conflict.updatedAt)}` : ''}, after you opened version {base.version}. Saving now makes yours the newest; the other version stays in the history. What would you like to do?
          </DialogContentText>
        </DialogContent>
        <DialogActions sx={{ flexWrap: 'wrap', gap: 1, justifyContent: 'flex-end' }}>
          <Button onClick={() => setConflict(null)}>Cancel</Button>
          <Button onClick={() => void resolveConflict('theirs')}>Load the newer version (discard mine)</Button>
          <Button onClick={() => void resolveConflict('copy')}>Save mine as a copy</Button>
          <Button variant="contained" color="warning" onClick={() => void resolveConflict('overwrite')}>
            Save mine as the newest
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={confirmDelete} onClose={() => setConfirmDelete(false)} aria-labelledby="del-title">
        <DialogTitle id="del-title">Delete this design?</DialogTitle>
        <DialogContent>
          <DialogContentText>"{base.doc.name}" and all its versions will be permanently deleted. This cannot be undone.</DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmDelete(false)}>Cancel</Button>
          <Button color="error" variant="contained" onClick={() => { setConfirmDelete(false); void remove(); }}>
            Delete
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

/** Drag (or use arrow keys) to resize the inputs panel on wide screens. */
function ResizeHandle({ width, onChange }: { width: number; onChange: (w: number) => void }) {
  const clamp = (w: number): number => Math.min(640, Math.max(320, w));
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    const startX = e.clientX;
    const startW = width;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent): void => onChange(clamp(startW + ev.clientX - startX));
    const up = (): void => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };
  return (
    <Box
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize inputs panel"
      aria-valuenow={width}
      aria-valuemin={320}
      aria-valuemax={640}
      tabIndex={0}
      className="no-print"
      onPointerDown={onPointerDown}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') onChange(clamp(width - 24));
        if (e.key === 'ArrowRight') onChange(clamp(width + 24));
      }}
      sx={{ width: 6, cursor: 'col-resize', flexShrink: 0, bgcolor: 'divider', '&:hover, &:focus-visible': { bgcolor: 'secondary.main' }, '&:focus-visible': { outline: 'none' }, touchAction: 'none' }}
    />
  );
}
