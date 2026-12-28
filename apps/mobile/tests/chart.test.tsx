import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ticksFor } from '@/components/chart';
import { Markdown } from '@/components/markdown';
import { i18n } from '@/i18n';
import { formatQuantity, formatShort } from '@/i18n/format';

const bars = {
  type: 'bar',
  title: 'Spese per categoria',
  unit: '€',
  labels: ['Casa', 'Rimborsi'],
  series: [{ name: 'Totale', values: [1250.5, -340] }],
};
const block = (chart: unknown) => `Ecco:\n\n\`\`\`chart\n${JSON.stringify(chart)}\n\`\`\``;
/** The drawing needs to know how wide it is. */
const measure = (width: number) =>
  act(() => {
    for (const view of screen.root?.queryAll((node) => 'onLayout' in node.props) ?? []) {
      fireEvent(view, 'layout', { nativeEvent: { layout: { width, height: 200, x: 0, y: 0 } } });
    }
  });

beforeEach(() => i18n.changeLanguage('it'));

it('draws bars with their values, and shows the same data as a table', async () => {
  await render(<Markdown text={block(bars)} />);
  expect(screen.getByLabelText('Spese per categoria')).toBeTruthy();
  await measure(320);
  const inside = { includeHiddenElements: true };
  expect(screen.getByText('1.250,50\u00a0€', inside)).toBeTruthy();
  expect(screen.getByText('-340\u00a0€', inside)).toBeTruthy();

  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Vedi i dati' })));
  for (const text of ['Voce', 'Totale', 'Casa', '1.250,50\u00a0€', 'Rimborsi', '-340\u00a0€']) {
    expect(screen.getByText(text)).toBeTruthy();
  }
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Vedi il grafico' })));
  expect(screen.queryByText('Voce')).toBeNull();
});

it('reads the point of a line that is touched, and the last one before that', async () => {
  const chart = {
    type: 'line',
    labels: ['gen', 'feb', 'mar'],
    series: [
      { name: 'Entrate', values: [100, 200, 300] },
      { name: 'Uscite', values: [50, null, 80] },
    ],
  };
  await render(<Markdown text={block(chart)} />);
  await measure(320);
  const inside = { includeHiddenElements: true };
  const reading = () =>
    ['300', '80', '100', '50', '200', '—'].filter((text) =>
      screen
        .queryAllByText(text, inside)
        .some(({ props }) => JSON.stringify(props.style).includes('600')),
    );
  expect(reading()).toEqual(['300', '80']);
  const plot = screen.root?.queryAll((node) => 'onResponderGrant' in node.props)[0];
  if (!plot) throw new Error('There is nothing to touch');
  await act(() => fireEvent(plot, 'responderGrant', { nativeEvent: { locationX: 30 } }));
  expect(reading()).toEqual(['100', '50']);
  await act(() => fireEvent(plot, 'responderMove', { nativeEvent: { locationX: 172 } }));
  expect(reading()).toEqual(['200', '—']);
});

it('waits for the end of a chart, and shows as text what cannot be drawn', async () => {
  const half = block(bars).slice(0, -30);
  const { rerender } = await render(<Markdown text={half} live />);
  expect(screen.getByText('Preparo il grafico…')).toBeTruthy();
  await rerender(<Markdown text={block(bars)} live />);
  expect(screen.getByLabelText('Spese per categoria')).toBeTruthy();
  // The answer ended there: hiding it would leave a hole.
  await rerender(<Markdown text={half} />);
  expect(screen.getByText(/"Spese per categoria"/)).toBeTruthy();
});

it('keeps the tables of an answer', async () => {
  await render(<Markdown text={'| Treno | Prezzo |\n|---|---:|\n| **8:10** | 39 € |'} />);
  for (const text of ['Treno', 'Prezzo', '8:10', '39 €'])
    expect(screen.getByText(text)).toBeTruthy();
});

it('chooses round values for the scale', () => {
  expect(ticksFor([0, 2460])).toEqual([0, 1000, 2000, 3000]);
  expect(ticksFor([-340, 8400])).toEqual([-5000, 0, 5000, 10_000]);
  // Small differences far from zero stay visible.
  expect(ticksFor([98, 101])).toEqual([98, 99, 100, 101]);
  expect(ticksFor([5, 5])).toEqual([4, 6]);
  expect(ticksFor([0, 0])).toEqual([0]);
  expect(ticksFor([0.02, 0.07])).toEqual([0, 0.025, 0.05, 0.075]);
});

it('writes quantities as people of that language do', async () => {
  expect(formatQuantity(12, '%')).toBe('12%');
  expect(formatQuantity(1234.5, 'EUR')).toBe('1.234,50\u00a0EUR');
  expect(formatQuantity(7.25, 'ore')).toBe('7,25\u00a0ore');
  expect(formatQuantity(0.0125, '')).toBe('0,0125');
  expect(formatQuantity(null, '€')).toBe('—');
  expect([500, 25_000, 1_500_000, 2e9].map(formatShort)).toEqual([
    '500',
    '25 mila',
    '1,5 Mln',
    '2 Mrd',
  ]);
  await i18n.changeLanguage('en');
  expect(formatQuantity(1234.5, '€')).toBe('1,234.50\u00a0€');
  expect(formatShort(25_000)).toBe('25k');
});
