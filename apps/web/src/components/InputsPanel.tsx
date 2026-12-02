import ExpandMore from '@mui/icons-material/ExpandMore';
import HelpOutline from '@mui/icons-material/HelpOutline';
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Box,
  Button,
  Chip,
  FormControlLabel,
  IconButton,
  ListItemText,
  Menu,
  MenuItem,
  Slider,
  Stack,
  Switch,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import {
  CAPACITY_SERIES_T,
  CRANE_TYPE_LABEL,
  DRIVE_LABEL,
  DRIVE_TYPES,
  DUTY_DESCRIPTION,
  DUTY_GROUPS,
  LIMITS,
  MECH_GROUPS,
  PRESETS,
  RAIL_SECTIONS,
  RAIL_TYPES,
  SHEET_STATUSES,
  STATUS_LABEL,
  mechLabel,
  type CraneInputs,
  type Issue,
} from '@crane/shared';
import { useEffect, useId, useState, type ReactNode } from 'react';

export type Patch = Partial<CraneInputs>;
export type FieldChip = { kind: 'text' | 'assumed'; reason: string };

const fieldIssues = (issues: Issue[], path: string): Issue[] => issues.filter((i) => i.path === path && i.severity !== 'info');
const worst = (issues: Issue[]): 'error' | 'warning' | null => (issues.some((i) => i.severity === 'error') ? 'error' : issues.length ? 'warning' : null);

function FieldMessage({ issues, help }: { issues: Issue[]; help: ReactNode }) {
  const first = issues[0];
  if (!first) return <>{help}</>;
  return (
    <>
      {first.message}
      {first.hint ? ` ${first.hint}` : ''}
    </>
  );
}

function Label({ text, tip, htmlFor, chip, optional }: { text: string; tip: string; htmlFor?: string; chip?: FieldChip | undefined; optional?: boolean | undefined }) {
  return (
    <Stack direction="row" alignItems="center" spacing={0.5} flexWrap="wrap" useFlexGap>
      <Typography component="label" htmlFor={htmlFor} variant="body2" sx={{ fontWeight: 650 }}>
        {text}
        {optional && (
          <Typography component="span" variant="caption" color="text.secondary" sx={{ fontWeight: 400 }}>
            {' '}
            (optional)
          </Typography>
        )}
      </Typography>
      <Tooltip title={tip} enterTouchDelay={0}>
        <IconButton size="small" aria-label={`What is ${text.toLowerCase()}?`} sx={{ p: 0.25 }}>
          <HelpOutline sx={{ fontSize: 16 }} />
        </IconButton>
      </Tooltip>
      {chip && (
        <Tooltip title={chip.reason}>
          <Chip size="small" label={chip.kind === 'text' ? 'From your description' : 'Assumed'} color={chip.kind === 'assumed' ? 'warning' : 'default'} variant="outlined" sx={{ height: 18, fontSize: '0.65rem' }} />
        </Tooltip>
      )}
    </Stack>
  );
}

// ---------------------------------------------------------------- field specs

interface Lim {
  min: number;
  max: number;
  step: number;
}
interface Opt {
  value: string | number;
  label: string;
  secondary?: string;
}
type Spec =
  | { kind: 'number'; path: keyof CraneInputs; label: string; unit: string; tip: string; help: string; lim: Lim; slider?: number; nullable?: boolean }
  | { kind: 'select'; path: keyof CraneInputs; label: string; tip: string; help: string; options: Opt[] }
  | { kind: 'text'; path: keyof CraneInputs; label: string; tip: string; help: string; max: number }
  | { kind: 'switch'; path: keyof CraneInputs; label: string; tip: string; help: string };

const driveOptions: Opt[] = DRIVE_TYPES.map((d) => ({ value: d, label: DRIVE_LABEL[d].toLowerCase() }));

const SECTIONS: { title: string; open: boolean; specs: Spec[] }[] = [
  {
    title: 'Capacity and duty',
    open: true,
    specs: [
      { kind: 'select', path: 'capacityT', label: 'Capacity', tip: 'Rated load: the heaviest load the crane is allowed to lift (safe working load), in tonnes. The choices are the standard preferred series (IS 3177).', help: 'Standard sizes only. Pick the heaviest load you will ever lift.', options: CAPACITY_SERIES_T.map((c) => ({ value: c, label: `${c} t` })) },
      { kind: 'select', path: 'dutyGroup', label: 'Crane group (FEM)', tip: 'How hard the crane works: how often it lifts and how close to full load. FEM A1 is occasional light use; A8 is near-continuous heavy use. Heavier groups get a deeper girder here.', help: 'Not sure? A5 suits a typical workshop.', options: DUTY_GROUPS.map((g) => ({ value: g, label: `FEM A${g}`, secondary: DUTY_DESCRIPTION[g] ?? '' })) },
      { kind: 'select', path: 'hoistGroup', label: 'Hoist group', tip: 'Mechanism group of the hoist (ISO 4301 M1-M8). M5 is the same as FEM 2m. Printed on the sheet; the tool does not judge it.', help: 'Usually from the hoist maker.', options: MECH_GROUPS.map((g) => ({ value: g, label: mechLabel(g) })) },
      { kind: 'select', path: 'travelGroup', label: 'Bridge travel group', tip: 'Mechanism group of the bridge travel drive (ISO 4301 M1-M8).', help: 'Usually the same as, or one below, the hoist group.', options: MECH_GROUPS.map((g) => ({ value: g, label: mechLabel(g) })) },
    ],
  },
  {
    title: 'Geometry',
    open: true,
    specs: [
      { kind: 'number', path: 'spanM', label: 'Span', unit: 'm', tip: 'Span is the distance between the centre-lines of the two runway rails the crane rides on. It is roughly the building width minus the clearance on each side.', help: 'Rail centre to rail centre, 5 to 31.5 m.', lim: LIMITS.spanM, slider: 0.5 },
      { kind: 'number', path: 'liftHeightM', label: 'Lift height', unit: 'm', tip: 'Lift height (height of lift) is how far the hook travels from its highest to its lowest position. It is not the building height.', help: 'Hook travel from highest to lowest position, 2 to 30 m.', lim: LIMITS.liftHeightM, slider: 0.5 },
    ],
  },
  {
    title: 'Hoist and trolley',
    open: false,
    specs: [
      { kind: 'switch', path: 'lowHeadroomHoist', label: 'Low-headroom hoist', tip: 'A compact hoist that sits between the girder flanges so the hook stays higher under the girder. Useful when the roof is low. The company sample uses one.', help: 'Keeps the hook closer to the girder.' },
      { kind: 'number', path: 'trolleyPositionPct', label: 'Trolley position', unit: '%', tip: 'Where the hoist is drawn along the bridge. 0 % puts the hook at its closest approach to the left rail; 100 % at the right. It only changes the picture, not the crane.', help: 'Drawing position only. 0 % = left end stop.', lim: LIMITS.trolleyPositionPct, slider: 1 },
      { kind: 'number', path: 'hoistSpeedFastMpm', label: 'Hoisting speed (fast)', unit: 'm/min', tip: 'Full hoisting speed.', help: 'Printed in the technical data.', lim: LIMITS.hoistSpeedFastMpm },
      { kind: 'number', path: 'hoistSpeedSlowMpm', label: 'Hoisting speed (slow)', unit: 'm/min', tip: 'Creep speed of a 2-speed hoist, for placing loads gently. Empty for a single-speed hoist.', help: 'Empty = single speed.', lim: LIMITS.hoistSpeedSlowMpm, nullable: true },
      { kind: 'number', path: 'traverseSpeedMpm', label: 'Traversing speed', unit: 'm/min', tip: 'Speed of the trolley along the girder.', help: 'Printed in the technical data.', lim: LIMITS.traverseSpeedMpm },
      { kind: 'select', path: 'traverseDrive', label: 'Traversing drive', tip: 'Stepless (frequency-controlled), 2-speed or single speed.', help: 'Stepless means smooth speed control from zero.', options: driveOptions },
      { kind: 'number', path: 'travelSpeedMpm', label: 'Travelling speed', unit: 'm/min', tip: 'Speed of the whole crane along the runway.', help: 'Printed in the technical data.', lim: LIMITS.travelSpeedMpm },
      { kind: 'select', path: 'travelDrive', label: 'Travelling drive', tip: 'Stepless (frequency-controlled), 2-speed or single speed.', help: 'Stepless means smooth speed control from zero.', options: driveOptions },
      { kind: 'number', path: 'trolleyWeightT', label: 'Weight of trolley', unit: 't', tip: 'Mass of the trolley with hoist, from the hoist maker.', help: 'Empty = TBC on the sheet; 10 % of capacity is assumed inside the calculations.', lim: LIMITS.trolleyWeightT, nullable: true },
      { kind: 'number', path: 'craneWeightT', label: 'Weight of crane', unit: 't', tip: 'Mass of the whole crane including the trolley, from your engineers.', help: 'Empty = TBC on the sheet; a rough estimate is used inside the wheel-load calculation.', lim: LIMITS.craneWeightT, nullable: true },
    ],
  },
  {
    title: 'Runway and building',
    open: false,
    specs: [
      { kind: 'select', path: 'railType', label: 'Runway rail', tip: "The rail on the runway beam that the crane wheels run on. DIN 536 'A' rails are named by head width in mm; the sample uses a flat 50x30 bar. Auto picks the lightest rail for the estimated wheel load.", help: 'Auto = lightest rail that covers the estimated wheel load.', options: RAIL_TYPES.map((r) => ({ value: r, label: r === 'auto' ? 'Auto (recommended)' : `${RAIL_SECTIONS[r].label} (head ${RAIL_SECTIONS[r].headWidth} mm)` })) },
      { kind: 'number', path: 'wallClearanceMm', label: 'Wall clearance (min.)', unit: 'mm', tip: 'Smallest gap between the rail centre-line and the building wall, each side. The sample uses 235 mm.', help: 'Printed as "Min." on the drawing.', lim: LIMITS.wallClearanceMm },
      { kind: 'number', path: 'hookApproachLeftMm', label: 'Hook approach, left (min.)', unit: 'mm', tip: 'Closest the hook can get to the left rail centre-line (hook approach). Hoist makers publish it.', help: 'Empty = estimated (Low confidence).', lim: LIMITS.hookApproachMm, nullable: true },
      { kind: 'number', path: 'hookApproachRightMm', label: 'Hook approach, right (min.)', unit: 'mm', tip: 'Closest the hook can get to the right rail centre-line.', help: 'Empty = estimated (Low confidence).', lim: LIMITS.hookApproachMm, nullable: true },
      { kind: 'number', path: 'railHeightAboveFloorMm', label: 'Rail height above floor', unit: 'mm', tip: 'Height of the top of the runway rail above the floor. With the lift height it fixes where the highest hook position is.', help: 'Empty = the minimum that gives this lift.', lim: LIMITS.railHeightAboveFloorMm, nullable: true },
      { kind: 'number', path: 'pendantHeightMm', label: 'Pendant height above floor', unit: 'mm', tip: 'Height of the pendant push-button station above the floor.', help: 'The sample uses 1000 mm.', lim: LIMITS.pendantHeightMm },
    ],
  },
  {
    title: 'Electrical',
    open: false,
    specs: [
      { kind: 'number', path: 'supplyVoltageV', label: 'Supply voltage', unit: 'V', tip: 'Three-phase mains voltage the crane is connected to.', help: 'The sample uses 380 V.', lim: LIMITS.supplyVoltageV },
      { kind: 'number', path: 'controlVoltageV', label: 'Control voltage', unit: 'V', tip: 'Low voltage of the pendant and control circuits.', help: 'Empty = not printed. The sample uses 48 V.', lim: LIMITS.controlVoltageV, nullable: true },
      { kind: 'select', path: 'supplyFrequencyHz', label: 'Frequency', tip: 'Mains frequency.', help: '50 Hz in most of the world, 60 Hz in the Americas.', options: [{ value: 50, label: '50 Hz' }, { value: 60, label: '60 Hz' }] },
      { kind: 'number', path: 'supplyPowerKw', label: 'Supply power', unit: 'kW', tip: 'Connected electrical power. It comes from the motor list, not from the geometry, so the tool never invents it.', help: 'Empty = TBC on the sheet.', lim: LIMITS.supplyPowerKw, nullable: true },
    ],
  },
  {
    title: 'Sheet and title block',
    open: false,
    specs: [
      { kind: 'text', path: 'drawingNo', label: 'Drawing number', tip: 'Document number printed in the title block.', help: 'Optional. Up to 30 characters.', max: 30 },
      { kind: 'text', path: 'customer', label: 'Customer', tip: 'Customer or project name printed in the title block.', help: 'Optional. Up to 60 characters.', max: 60 },
      { kind: 'select', path: 'status', label: 'Status', tip: 'Drawing status. It decides the text of the vertical stamp on the sheet.', help: 'Preliminary prints "Preliminary drawing / offer only".', options: SHEET_STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s].charAt(0) + STATUS_LABEL[s].slice(1).toLowerCase() })) },
      { kind: 'switch', path: 'endStopNote', label: 'Note: end stop by customer', tip: 'Adds the note "Crane end stop supplied by customer" to the sheet.', help: 'The sample carries this note.' },
      { kind: 'text', path: 'paintColour', label: 'Bridge paint', tip: 'Paint system and colour printed in the technical data.', help: 'For example E120 / RAL 1028.', max: 30 },
    ],
  },
];

// ---------------------------------------------------------------- number field

interface NumberProps {
  spec: Extract<Spec, { kind: 'number' }>;
  value: number | null;
  issues: Issue[];
  chip: FieldChip | undefined;
  onChange: (n: number | null) => void;
}

/** Slider (where useful) plus numeric field. The text keeps what you type (even "12.") and reports NaN when it is not a number. */
function NumberField({ spec, value, issues, chip, onChange }: NumberProps) {
  const id = useId();
  const mine = fieldIssues(issues, spec.path);
  const [text, setText] = useState(value === null ? '' : String(value));
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    if (!typing) setText(value === null || Number.isNaN(value) ? '' : String(value));
  }, [value, typing]);
  const { min, max } = spec.lim;
  const sliderValue = value !== null && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min;
  const state = worst(mine);
  return (
    <>
      <Label text={spec.label} tip={spec.tip} htmlFor={`${id}-num`} chip={chip} optional={spec.nullable} />
      <Stack direction="row" spacing={2} alignItems="flex-start">
        {spec.slider !== undefined && (
          <Slider
            value={sliderValue}
            min={min}
            max={max}
            step={spec.slider}
            onChange={(_e, v) => {
              setTyping(false);
              onChange(Number((v as number).toFixed(2)));
            }}
            aria-label={`${spec.label} slider`}
            getAriaValueText={(v) => `${v} ${spec.unit}`}
            sx={{ mt: 1.4, flex: 1 }}
            color={state === 'error' ? 'error' : 'primary'}
          />
        )}
        <TextField
          id={`${id}-num`}
          value={text}
          onFocus={() => setTyping(true)}
          onBlur={() => setTyping(false)}
          onChange={(e) => {
            setText(e.target.value);
            const t = e.target.value.trim().replace(',', '.');
            onChange(t === '' ? (spec.nullable ? null : Number.NaN) : Number(t));
          }}
          inputProps={{ inputMode: 'decimal', 'aria-describedby': `${id}-msg`, 'aria-invalid': state === 'error' }}
          InputProps={{ endAdornment: <Typography variant="caption" color="text.secondary">{spec.unit}</Typography> }}
          error={state === 'error'}
          color={state === 'warning' ? 'warning' : undefined}
          placeholder={spec.nullable ? 'TBC' : undefined}
          sx={{ width: spec.slider !== undefined ? 118 : '100%' }}
        />
      </Stack>
      <Typography id={`${id}-msg`} variant="caption" sx={{ display: 'block', mt: 0.25, color: state === 'error' ? 'error.main' : state === 'warning' ? 'warning.main' : 'text.secondary' }}>
        <FieldMessage issues={mine} help={spec.help} />
      </Typography>
    </>
  );
}

// ---------------------------------------------------------------- panel

interface Props {
  inputs: CraneInputs;
  issues: Issue[];
  notes: string;
  /** Fields filled from "Describe your crane", and why. */
  chips: Partial<Record<keyof CraneInputs, FieldChip>>;
  onChange: (p: Patch) => void;
  onNotes: (n: string) => void;
  onPreset: (inputs: CraneInputs, label: string) => void;
  /** Mouse over / out of a field, for linking to the drawing. */
  onFieldHover?: (field: string | null) => void;
  /** Rendered above the sections (the "Describe your crane" box). */
  top?: ReactNode;
}

export function InputsPanel({ inputs, issues, notes, chips, onChange, onNotes, onPreset, onFieldHover, top }: Props) {
  const [presetAnchor, setPresetAnchor] = useState<HTMLElement | null>(null);

  const renderSpec = (spec: Spec): ReactNode => {
    const path = spec.path;
    const mine = fieldIssues(issues, path);
    const chip = chips[path];
    const raw = inputs[path];
    const id = `field-${path}`;
    const hover = { onMouseEnter: () => onFieldHover?.(path), onMouseLeave: () => onFieldHover?.(null) };
    switch (spec.kind) {
      case 'number':
        return (
          <Box key={path} id={id} {...hover}>
            <NumberField spec={spec} value={raw as number | null} issues={issues} chip={chip} onChange={(n) => onChange({ [path]: n } as Patch)} />
          </Box>
        );
      case 'select': {
        const cur = spec.options.find((o) => o.value === raw);
        return (
          <Box key={path} id={id} {...hover}>
            <Label text={spec.label} tip={spec.tip} htmlFor={`sel-${path}`} chip={chip} />
            <TextField
              select
              fullWidth
              id={`sel-${path}`}
              value={cur ? String(cur.value) : ''}
              onChange={(e) => {
                const o = spec.options.find((x) => String(x.value) === e.target.value);
                if (o) onChange({ [path]: o.value } as Patch);
              }}
              error={mine.some((i) => i.severity === 'error')}
              color={mine.length ? 'warning' : undefined}
              helperText={<FieldMessage issues={mine} help={spec.help} />}
              SelectProps={{ renderValue: (v) => spec.options.find((o) => String(o.value) === String(v))?.label ?? String(v) }}
              inputProps={{ 'aria-label': spec.label }}
              sx={{ mt: 0.5 }}
            >
              {spec.options.map((o) => (
                <MenuItem key={String(o.value)} value={String(o.value)}>
                  {o.secondary ? <ListItemText primary={o.label} secondary={o.secondary} /> : o.label}
                </MenuItem>
              ))}
            </TextField>
          </Box>
        );
      }
      case 'text':
        return (
          <Box key={path} id={id} {...hover}>
            <Label text={spec.label} tip={spec.tip} htmlFor={`txt-${path}`} chip={chip} />
            <TextField
              fullWidth
              id={`txt-${path}`}
              value={String(raw ?? '')}
              onChange={(e) => onChange({ [path]: e.target.value } as Patch)}
              error={mine.some((i) => i.severity === 'error')}
              helperText={<FieldMessage issues={mine} help={spec.help} />}
              inputProps={{ maxLength: spec.max + 20 }}
              sx={{ mt: 0.5 }}
            />
          </Box>
        );
      case 'switch':
        return (
          <Box key={path} id={id} {...hover}>
            <FormControlLabel
              control={<Switch checked={Boolean(raw)} onChange={(e) => onChange({ [path]: e.target.checked } as Patch)} inputProps={{ 'aria-describedby': `help-${path}` }} />}
              label={
                <Stack direction="row" alignItems="center" spacing={0.5}>
                  <span>{spec.label}</span>
                  <Tooltip title={spec.tip}>
                    <IconButton size="small" aria-label={`What is ${spec.label.toLowerCase()}?`} sx={{ p: 0.25 }}>
                      <HelpOutline sx={{ fontSize: 16 }} />
                    </IconButton>
                  </Tooltip>
                </Stack>
              }
            />
            <Typography id={`help-${path}`} variant="caption" color={mine.length ? 'error' : 'text.secondary'} sx={{ display: 'block' }}>
              <FieldMessage issues={mine} help={spec.help} />
            </Typography>
          </Box>
        );
    }
  };

  return (
    <Stack spacing={1.5}>
      {top}
      <Box>
        <Button variant="outlined" fullWidth onClick={(e) => setPresetAnchor(e.currentTarget)} aria-haspopup="menu" data-testid="presets-button">
          Start from a preset…
        </Button>
        <Menu anchorEl={presetAnchor} open={!!presetAnchor} onClose={() => setPresetAnchor(null)}>
          {PRESETS.map((p) => (
            <MenuItem key={p.id} onClick={() => { setPresetAnchor(null); onPreset(p.inputs, p.label); }}>
              <ListItemText primary={p.label} secondary={p.description} />
            </MenuItem>
          ))}
        </Menu>
      </Box>

      <Typography variant="body2" color="text.secondary">
        Crane type: <b>{CRANE_TYPE_LABEL['single-girder']}</b> with underhung hoist and pendant control (the only type built).
      </Typography>

      {SECTIONS.map((sec) => (
        <Accordion key={sec.title} defaultExpanded={sec.open} disableGutters variant="outlined" square sx={{ '&:before': { display: 'none' } }}>
          <AccordionSummary expandIcon={<ExpandMore />}>
            <Typography variant="subtitle2" component="h3">
              {sec.title}
            </Typography>
          </AccordionSummary>
          <AccordionDetails>
            <Stack spacing={2.5}>
              {sec.specs.map(renderSpec)}
              {sec.title === 'Sheet and title block' && (
                <TextField label="Notes" value={notes} onChange={(e) => onNotes(e.target.value)} multiline minRows={3} fullWidth inputProps={{ maxLength: 2000 }} helperText="Saved with the design. Not printed on the drawing." />
              )}
            </Stack>
          </AccordionDetails>
        </Accordion>
      ))}
    </Stack>
  );
}
