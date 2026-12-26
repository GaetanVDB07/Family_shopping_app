import type { ComponentProps } from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { AddItemForm } from '@/components/add-item-form';
import { groceryItem } from '../helpers/grocery-item';

const toastSpy = vi.fn();

vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: toastSpy }),
}));

describe('AddItemForm', () => {
  function renderForm(props: Partial<ComponentProps<typeof AddItemForm>> = {}) {
    const onAddItem = vi.fn().mockResolvedValue(undefined);
    const onReactivateItem = vi.fn();
    render(
      <AddItemForm
        onAddItem={onAddItem}
        onReactivateItem={onReactivateItem}
        isLoading={false}
        existingItems={[]}
        {...props}
      />,
    );
    return { onAddItem, onReactivateItem, input: screen.getByPlaceholderText('Voeg een item toe...') };
  }

  const typeName = (input: HTMLElement, value: string) => fireEvent.change(input, { target: { value } });

  async function submitForm(input: HTMLElement) {
    await act(async () => {
      fireEvent.submit(input.closest('form')!);
      await Promise.resolve();
    });
  }

  beforeEach(() => {
    toastSpy.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('ignores bounce, toolbars and zoom but stays above the keyboard while editing', () => {
    const viewport = Object.assign(new EventTarget(), { height: innerHeight - 60, offsetTop: -130, scale: 1 });
    vi.stubGlobal('visualViewport', viewport);
    renderForm();
    const field = screen.getByLabelText('Voeg een item toe');
    const panel = field.closest('[data-add-item-panel]');
    const scroll = (covered: number, offsetTop: number, scale = 1) => act(() => {
      Object.assign(viewport, { height: innerHeight - covered, offsetTop, scale });
      viewport.dispatchEvent(new Event('scroll'));
    });
    expect(panel).toHaveStyle({ bottom: '0px' });
    act(() => field.focus());
    scroll(60, -125);
    expect(panel).toHaveStyle({ bottom: '0px' });
    scroll(320, 0, 2);
    expect(panel).toHaveStyle({ bottom: '0px' });
    scroll(320, 25);
    expect(panel).toHaveStyle({ bottom: '295px' });
    scroll(320, -80);
    expect(panel).toHaveStyle({ bottom: '320px' });
    act(() => field.blur());
    scroll(320, 0);
    expect(panel).toHaveStyle({ bottom: '0px' });
  });

  it('preserves collapsed detail values until a history selection resets the draft', () => {
    const { input: name } = renderForm({ existingItems: [groceryItem({ name: 'Melk', completed: true })] });
    expect(screen.queryByLabelText('Notitie (optioneel)')).toBeNull();
    typeName(name, 'mel');
    expect(screen.queryByLabelText('Aantal (optioneel)')).toBeNull();
    fireEvent.click(screen.getByText('Meer details'));
    fireEvent.change(screen.getByLabelText('Aantal (optioneel)'), { target: { value: '2' } });
    fireEvent.click(screen.getByText('Minder details'));
    expect(screen.queryByLabelText('Aantal (optioneel)')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Meer details'));
    expect(screen.getByLabelText('Aantal (optioneel)')).toHaveValue('2');
    fireEvent.click(screen.getByRole('button', { name: 'Melk' }));
    typeName(name, 'Brood');
    fireEvent.click(screen.getByText('Meer details'));
    expect(screen.getByLabelText('Aantal (optioneel)')).toHaveValue('');
  });

  it('suggests a product once despite extra spaces in its name or the query', () => {
    render(
      <AddItemForm
        onAddItem={vi.fn()}
        onReactivateItem={vi.fn()}
        isLoading={false}
        existingItems={[]}
        historyItems={[groceryItem({ name: 'Volle  melk', completed: true })]}
        shopping={{
          color: 'teal', icon: 'home', budgetCents: null, favoriteStores: [], lists: [], purchases: [],
          recurring: [{ id: 'rule', listId: null, name: 'Volle melk', barcode: null, quantity: null, unit: null,
            priceCents: null, lastAddedAt: '2020-01-01' }],
        }}
      />,
    );
    const name = screen.getByPlaceholderText('Voeg een item toe...');
    fireEvent.change(name, { target: { value: 'volle' } });
    expect(screen.getAllByRole('button', { name: /Volle\s+melk/ })).toHaveLength(1);
    fireEvent.change(name, { target: { value: 'volle  m' } });
    expect(screen.getAllByRole('button', { name: /Volle\s+melk/ })).toHaveLength(1);
  });

  it('reactivates a completed item when selecting a suggestion', async () => {
    const { input, onAddItem, onReactivateItem } = renderForm({
      existingItems: [
        groceryItem({ id: 1, name: 'Apples', completed: true }),
        groceryItem({ id: 2, name: 'Apple pie', completed: false }),
      ],
    });

    typeName(input, 'app');

    const suggestion = await screen.findByRole('button', { name: 'Apples' });
    expect(screen.queryByRole('button', { name: 'Apple pie' })).toBeNull();
    fireEvent.mouseDown(suggestion);
    expect(onReactivateItem).not.toHaveBeenCalled();
    fireEvent.click(suggestion);

    expect(onReactivateItem).toHaveBeenCalledTimes(1);
    expect(onReactivateItem).toHaveBeenCalledWith(1);
    expect(input).toHaveValue('');
    expect(onAddItem).not.toHaveBeenCalled();
  });

  it('warns and blocks adding an active duplicate item', async () => {
    const { input, onAddItem } = renderForm({
      existingItems: [groceryItem({ id: 5, name: 'Rode paprika', completed: false })],
    });
    typeName(input, '  rode   paprika  ');

    expect(screen.getByText('Rode paprika staat al op de lijst')).toBeInTheDocument();

    await submitForm(input);

    expect(onAddItem).not.toHaveBeenCalled();
    expect(toastSpy).toHaveBeenCalledWith({
      title: 'Staat al op de lijst',
      description: 'Rode paprika staat al op de lijst',
    });
  });

  it('prefers the most recently completed item when multiple history matches exist', () => {
    const { input, onReactivateItem } = renderForm({
      historyItems: [
        groceryItem({ id: 1, name: 'Melk', completed: true, completedAt: new Date('2026-01-01') }),
        groceryItem({ id: 2, name: 'Melk', completed: true, completedAt: new Date('2026-06-01') }),
      ],
    });

    typeName(input, 'mel');

    fireEvent.click(screen.getByRole('button', { name: 'Melk' }));

    expect(onReactivateItem).toHaveBeenCalledWith(2);
  });

  it('submits a trimmed item after blur and clears the draft', async () => {
    const { input, onAddItem } = renderForm();
    typeName(input, '  Melk  ');
    fireEvent.blur(input);

    const submitButton = screen.getByRole('button', { name: 'Voeg toe (Melk)' });
    expect(submitButton).toHaveTextContent('Voeg toe');

    await act(async () => {
      fireEvent.click(submitButton);
      await Promise.resolve();
    });

    expect(onAddItem).toHaveBeenCalledExactlyOnceWith('Melk', undefined);
    expect(input).toHaveValue('');
  });

  it('trims notes, quantity and unit before submitting', async () => {
    const { input, onAddItem } = renderForm();
    typeName(input, 'Melk');
    fireEvent.click(screen.getByRole('button', { name: /Meer details/i }));
    fireEvent.change(screen.getByLabelText('Notitie (optioneel)'), { target: { value: '  Halfvolle melk  ' } });
    fireEvent.change(screen.getByLabelText('Aantal (optioneel)'), {
      target: { value: ' 2 ' },
    });
    fireEvent.change(screen.getByLabelText('Eenheid (optioneel)'), {
      target: { value: ' L ' },
    });

    await submitForm(input);

    expect(onAddItem).toHaveBeenCalledWith('Melk', {
      notes: 'Halfvolle melk',
      quantity: '2',
      unit: 'L',
    });
  });

  it.each([
    ['hides', 'a touch device', false],
    ['shows', 'a precise pointer with hover', true],
  ])('%s the Enter hint for %s', (_action, _device, matches) => {
    vi.stubGlobal('matchMedia', () => ({ matches, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    const { input } = renderForm();

    typeName(input, 'Melk');

    expect(screen.queryAllByText('Druk op Enter om "Melk" toe te voegen')).toHaveLength(matches ? 1 : 0);
  });
});
