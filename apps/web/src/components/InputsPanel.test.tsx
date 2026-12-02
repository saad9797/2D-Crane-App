import { DEFAULT_INPUTS, analyze, type CraneInputs } from '@crane/shared';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useMemo, useState } from 'react';
import { vi } from 'vitest';
import { withProviders } from '../test/render';
import { InputsPanel, type FieldChip, type Patch } from './InputsPanel';

/** The panel wired the way the editor wires it: state in, live validation out. */
function Harness({ start = DEFAULT_INPUTS, chips = {}, onFieldHover }: { start?: CraneInputs; chips?: Partial<Record<keyof CraneInputs, FieldChip>>; onFieldHover?: (f: string | null) => void }) {
  const [inputs, setInputs] = useState(start);
  const issues = useMemo(() => analyze(inputs).issues, [inputs]);
  return (
    <InputsPanel
      inputs={inputs}
      issues={issues}
      notes=""
      chips={chips}
      onNotes={() => {}}
      onChange={(p: Patch) => setInputs((i) => ({ ...i, ...p }))}
      onPreset={(next) => setInputs(next)}
      {...(onFieldHover ? { onFieldHover } : {})}
    />
  );
}

const field = (name: string): HTMLElement => document.getElementById(`field-${name}`) as HTMLElement;
const textbox = (name: string): HTMLInputElement => within(field(name)).getByRole('textbox') as HTMLInputElement;
const open = async (user: ReturnType<typeof userEvent.setup>, section: string): Promise<void> => {
  await user.click(screen.getByRole('button', { name: section }));
};

describe('InputsPanel validation display', () => {
  it('shows the range error under the field, marks it invalid and says how to fix it', async () => {
    const user = userEvent.setup();
    render(withProviders(<Harness />));
    expect(textbox('spanM')).toHaveAttribute('aria-invalid', 'false');
    await user.clear(textbox('spanM'));
    await user.type(textbox('spanM'), '99');
    expect(textbox('spanM')).toHaveAttribute('aria-invalid', 'true');
    const message = await screen.findByText('Span must be at most 31.5 m.');
    expect(message).toBeVisible();
    expect(textbox('spanM').getAttribute('aria-describedby')).toBe(message.closest('[id]')?.id);
  });

  it('returns to the normal helper text once the value is valid again', async () => {
    const user = userEvent.setup();
    render(withProviders(<Harness />));
    await user.clear(textbox('spanM'));
    await user.type(textbox('spanM'), '99');
    await screen.findByText('Span must be at most 31.5 m.');
    await user.clear(textbox('spanM'));
    await user.type(textbox('spanM'), '24');
    expect(screen.queryByText(/must be at most/)).not.toBeInTheDocument();
    expect(textbox('spanM')).toHaveAttribute('aria-invalid', 'false');
    expect(screen.getByText('Rail centre to rail centre, 5 to 31.5 m.')).toBeVisible();
  });

  it.each([
    ['', 'must be a number'],
    ['abc', 'must be a number'],
    ['12.34', 'steps of 0.1'],
    ['4', 'at least 5 m'],
  ])('rejects "%s" with a readable message', async (typed, expected) => {
    const user = userEvent.setup();
    render(withProviders(<Harness />));
    await user.clear(textbox('spanM'));
    if (typed) await user.type(textbox('spanM'), typed);
    expect(await screen.findByText(new RegExp(expected))).toBeVisible();
    expect(textbox('spanM')).toHaveAttribute('aria-invalid', 'true');
  });

  it('keeps what you type, including a trailing decimal point', async () => {
    const user = userEvent.setup();
    render(withProviders(<Harness />));
    await user.clear(textbox('spanM'));
    await user.type(textbox('spanM'), '12.');
    expect(textbox('spanM').value).toBe('12.');
  });

  it('shows a cross-field rule on the capacity field with its hint', async () => {
    const user = userEvent.setup();
    render(withProviders(<Harness />));
    await user.click(within(field('capacityT')).getByRole('combobox'));
    await user.click(await screen.findByRole('option', { name: '32 t' }));
    expect(await screen.findByText(/limited to 20 t here.*Double girders are not built/i)).toBeVisible();
  });

  it('flags a slow hoisting speed that is not slower than the fast one', async () => {
    const user = userEvent.setup();
    render(withProviders(<Harness />));
    await open(user, 'Hoist and trolley');
    await user.clear(textbox('hoistSpeedSlowMpm'));
    await user.type(textbox('hoistSpeedSlowMpm'), '7');
    expect(await screen.findByText(/slow hoisting speed must be lower/i)).toBeVisible();
    expect(textbox('hoistSpeedSlowMpm')).toHaveAttribute('aria-invalid', 'true');
  });

  it('optional fields: empty means TBC, not an error, and not zero', async () => {
    const user = userEvent.setup();
    render(withProviders(<Harness />));
    await open(user, 'Hoist and trolley');
    expect(textbox('craneWeightT').value).toBe('8.9');
    await user.clear(textbox('craneWeightT'));
    expect(textbox('craneWeightT')).toHaveAttribute('aria-invalid', 'false');
    expect(textbox('craneWeightT')).toHaveAttribute('placeholder', 'TBC');
    expect(screen.getAllByText(/Empty = TBC on the sheet/).length).toBeGreaterThan(0);
  });

  it('applies a preset', async () => {
    const user = userEvent.setup();
    render(withProviders(<Harness />));
    await user.click(screen.getByTestId('presets-button'));
    await user.click(await screen.findByRole('menuitem', { name: /5 t × 15 m/ }));
    expect(textbox('spanM').value).toBe('15');
  });

  it('marks fields filled from a description, and says why when a value was assumed', async () => {
    render(
      withProviders(
        <Harness chips={{ spanM: { kind: 'text', reason: 'Read "25 m span" in your description.' }, dutyGroup: { kind: 'assumed', reason: '"heavy use" mapped to A6.' } }} />,
      ),
    );
    expect(within(field('spanM')).getByText('From your description')).toBeVisible();
    expect(within(field('dutyGroup')).getByText('Assumed')).toBeVisible();
  });

  it('reports mouse over and out of a field so the drawing can follow', async () => {
    const user = userEvent.setup();
    const hover = vi.fn();
    render(withProviders(<Harness onFieldHover={hover} />));
    await user.hover(field('spanM'));
    expect(hover).toHaveBeenLastCalledWith('spanM');
    await user.unhover(field('spanM'));
    expect(hover).toHaveBeenLastCalledWith(null);
  });
});
