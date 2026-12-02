import {
  Alert,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  List,
  ListItemButton,
  ListItemText,
  Skeleton,
  Stack,
  Typography,
} from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, ApiProblem } from '../api/client';
import { formatDate } from '../lib/hooks';

interface Props {
  open: boolean;
  designId: string | null;
  currentVersion: number | null;
  /** Unsaved edits would be replaced by a restore. */
  dirty: boolean;
  busy: boolean;
  onClose: () => void;
  onRestore: (n: number) => void;
}

/** Every save is a version. Restoring one saves a copy of it as the newest version; nothing is overwritten. */
export function VersionsDialog({ open, designId, currentVersion, dirty, busy, onClose, onRestore }: Props) {
  const [picked, setPicked] = useState<number | null>(null);
  const list = useQuery({ queryKey: ['versions', designId, currentVersion], queryFn: () => api.listVersions(designId as string), enabled: open && !!designId, gcTime: 0 });
  const detail = useQuery({ queryKey: ['version', designId, picked], queryFn: () => api.getVersion(designId as string, picked as number), enabled: open && !!designId && picked !== null, gcTime: 0 });
  const items = list.data?.items ?? [];
  const sel = items.find((v) => v.n === picked);

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm" aria-labelledby="versions-title">
      <DialogTitle id="versions-title">Versions</DialogTitle>
      <DialogContent dividers>
        {!designId && <Alert severity="info">Save the design once to start its history.</Alert>}
        {list.isPending && designId && <Skeleton variant="rectangular" height={120} />}
        {list.isError && <Alert severity="error">{list.error instanceof ApiProblem ? list.error.message : 'Could not load the versions.'}</Alert>}
        <List dense disablePadding aria-label="Saved versions">
          {items.map((v) => (
            <ListItemButton key={v.n} selected={picked === v.n} onClick={() => setPicked(v.n)} data-testid={`version-${v.n}`}>
              <ListItemText
                primary={
                  <Stack direction="row" spacing={1} alignItems="center">
                    <Typography sx={{ fontWeight: 700 }}>v{v.n}</Typography>
                    <Typography variant="body2">{v.capacityT} t × {v.spanM} m</Typography>
                    {v.current && <Chip size="small" label="Current" color="primary" sx={{ height: 18 }} />}
                  </Stack>
                }
                secondary={`${formatDate(v.createdAt)}${v.note ? ` · ${v.note}` : ''}`}
              />
            </ListItemButton>
          ))}
        </List>
        {sel && (
          <Stack spacing={0.5} sx={{ mt: 2 }} aria-live="polite">
            <Typography variant="subtitle2">v{sel.n}</Typography>
            {detail.isPending ? (
              <Skeleton width="60%" />
            ) : detail.data ? (
              <Typography variant="body2">
                {detail.data.version.inputs.capacityT} t · span {detail.data.version.inputs.spanM} m · lift {detail.data.version.inputs.liftHeightM} m · FEM A{detail.data.version.inputs.dutyGroup} · {detail.data.version.checks.length} checks stored
              </Typography>
            ) : null}
            {dirty && <Alert severity="warning">You have unsaved changes. Restoring replaces them.</Alert>}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
        <Button variant="contained" disabled={!sel || sel.current || busy} onClick={() => sel && onRestore(sel.n)} data-testid="restore-version">
          {busy ? 'Restoring…' : sel ? `Restore v${sel.n} as a new version` : 'Restore'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
