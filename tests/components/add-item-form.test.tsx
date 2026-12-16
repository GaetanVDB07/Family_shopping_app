import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { AddItemForm } from '@/components/add-item-form';
import type { GroceryItem } from '@shared/schema';

const toastSpy = vi.fn();

vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: toastSpy }),
}));

describe('AddItemForm', () => {
  const baseItem = (overrides: Partial<GroceryItem> = {}): GroceryItem => ({
    id: 1,
    name: 'Sample',
    quantity: null,
    unit: null,
    notes: null,
    completed: false,
    addedBy: 'user-1',
    addedByName: null,
    familyId: 'family-1',
    addedAt: new Date(),
    sortOrder: 0,
    completedAt: null,
    archivedAt: null,
    createdAt: new Date(),
    ...overrides,
  });

  beforeEach(() => {
    toastSpy.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('ignores bounce, toolbars and zoom but stays above the keyboard while editing', () => {
    const viewport = Object.assign(new EventTarget(), { height: innerHeight - 60, offsetTop: -130, scale: 1 });
    vi.stubGlobal('visualViewport', viewport);
    render(<AddItemForm onAddItem={vi.fn()} onReactivateItem={vi.fn()} isLoading={false} existingItems={[]} />);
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

  it('hides optional fields until the user expands Meer details', () => {
    render(
      <AddItemForm
        onAddItem={vi.fn()}
        onReactivateItem={vi.fn()}
        isLoading={false}
        existingItems={[]}
      />
    );

    expect(screen.queryByLabelText('Aantal (optioneel)')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Notitie (optioneel)')).not.toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText('Voeg een item toe...'), {
      target: { value: 'Melk' },
    });

    expect(screen.queryByLabelText('Aantal (optioneel)')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Meer details/i }));

    expect(screen.getByLabelText('Aantal (optioneel)')).toBeInTheDocument();
    expect(screen.getByLabelText('Notitie (optioneel)')).toBeInTheDocument();
  });

  it('preserves collapsed detail values until a history selection resets the draft', () => {
    render(
      <AddItemForm
        onAddItem={vi.fn()}
        onReactivateItem={vi.fn()}
        isLoading={false}
        existingItems={[baseItem({ name: 'Melk', completed: true })]}
      />,
    );
    const name = screen.getByPlaceholderText('Voeg een item toe...');
    fireEvent.change(name, { target: { value: 'mel' } });
    fireEvent.click(screen.getByText('Meer details'));
    fireEvent.change(screen.getByLabelText('Aantal (optioneel)'), { target: { value: '2' } });
    fireEvent.click(screen.getByText('Minder details'));
    expect(screen.queryByLabelText('Aantal (optioneel)')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Meer details'));
    expect(screen.getByLabelText('Aantal (optioneel)')).toHaveValue('2');
    fireEvent.click(screen.getByRole('button', { name: 'Melk' }));
    fireEvent.change(name, { target: { value: 'Brood' } });
    fireEvent.click(screen.getByText('Meer details'));
    expect(screen.getByLabelText('Aantal (optioneel)')).toHaveValue('');
  });

  it('reactivates a completed item when selecting a suggestion', async () => {
    const onAddItem = vi.fn().mockResolvedValue(undefined);
    const onReactivateItem = vi.fn();

    render(
      <AddItemForm
        onAddItem={onAddItem}
        onReactivateItem={onReactivateItem}
        isLoading={false}
        existingItems={[
          baseItem({ id: 1, name: 'Apples', completed: true }),
          baseItem({ id: 2, name: 'Banana', completed: false }),
        ]}
      />
    );

    const input = screen.getByPlaceholderText('Voeg een item toe...') as HTMLInputElement;

    fireEvent.change(input, { target: { value: 'app' } });

    const suggestion = await screen.findByRole('button', { name: 'Apples' });
    fireEvent.click(suggestion);

    expect(onReactivateItem).toHaveBeenCalledTimes(1);
    expect(onReactivateItem).toHaveBeenCalledWith(1);
    expect(input.value).toBe('');
    expect(onAddItem).not.toHaveBeenCalled();
  });

  it('does not select a suggestion on mouse down, only on click', async () => {
    const onReactivateItem = vi.fn();

    render(
      <AddItemForm
        onAddItem={vi.fn()}
        onReactivateItem={onReactivateItem}
        isLoading={false}
        existingItems={[baseItem({ id: 1, name: 'Apples', completed: true })]}
      />
    );

    fireEvent.change(screen.getByPlaceholderText('Voeg een item toe...'), {
      target: { value: 'app' },
    });

    const suggestion = await screen.findByRole('button', { name: 'Apples' });
    fireEvent.mouseDown(suggestion);

    expect(onReactivateItem).not.toHaveBeenCalled();

    fireEvent.click(suggestion);

    expect(onReactivateItem).toHaveBeenCalledTimes(1);
    expect(onReactivateItem).toHaveBeenCalledWith(1);
  });

  it('does not suggest pending items that are already on the list', () => {
    render(
      <AddItemForm
        onAddItem={vi.fn()}
        onReactivateItem={vi.fn()}
        isLoading={false}
        existingItems={[baseItem({ id: 5, name: 'Carrots', completed: false })]}
      />
    );

    fireEvent.change(screen.getByPlaceholderText('Voeg een item toe...'), {
      target: { value: 'car' },
    });

    expect(screen.queryByRole('button', { name: 'Carrots' })).not.toBeInTheDocument();
  });

  it('warns and blocks adding an active duplicate item', async () => {
    const onAddItem = vi.fn().mockResolvedValue(undefined);

    render(
      <AddItemForm
        onAddItem={onAddItem}
        onReactivateItem={vi.fn()}
        isLoading={false}
        existingItems={[baseItem({ id: 5, name: 'Melk', completed: false })]}
      />
    );

    const input = screen.getByPlaceholderText('Voeg een item toe...') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '  melk  ' } });

    expect(screen.getByText('Melk staat al op de lijst')).toBeInTheDocument();

    const form = input.closest('form');
    await act(async () => {
      fireEvent.submit(form!);
      await Promise.resolve();
    });

    expect(onAddItem).not.toHaveBeenCalled();
    expect(toastSpy).toHaveBeenCalledWith({
      title: 'Staat al op de lijst',
      description: 'Melk staat al op de lijst',
    });
  });

  it('normalizes extra spaces when detecting active duplicates', () => {
    render(
      <AddItemForm
        onAddItem={vi.fn()}
        onReactivateItem={vi.fn()}
        isLoading={false}
        existingItems={[baseItem({ id: 5, name: 'Rode paprika', completed: false })]}
      />
    );

    fireEvent.change(screen.getByPlaceholderText('Voeg een item toe...'), {
      target: { value: 'rode   paprika' },
    });

    expect(screen.getByText('Rode paprika staat al op de lijst')).toBeInTheDocument();
  });

  it('prefers the most recently completed item when multiple history matches exist', () => {
    const onReactivateItem = vi.fn();

    render(
      <AddItemForm
        onAddItem={vi.fn()}
        onReactivateItem={onReactivateItem}
        isLoading={false}
        existingItems={[]}
        historyItems={[
          baseItem({ id: 1, name: 'Melk', completed: true, completedAt: new Date('2026-01-01') }),
          baseItem({ id: 2, name: 'Melk', completed: true, completedAt: new Date('2026-06-01') }),
        ]}
      />
    );

    fireEvent.change(screen.getByPlaceholderText('Voeg een item toe...'), {
      target: { value: 'mel' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Melk' }));

    expect(onReactivateItem).toHaveBeenCalledWith(2);
  });

  it('submits a new item and clears the field', async () => {
    const onAddItem = vi.fn().mockResolvedValue(undefined);
    const onReactivateItem = vi.fn();

    render(
      <AddItemForm
        onAddItem={onAddItem}
        onReactivateItem={onReactivateItem}
        isLoading={false}
        existingItems={[]}
      />
    );

    const input = screen.getByPlaceholderText('Voeg een item toe...') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '  Bread  ' } });

    const form = input.closest('form');
    await act(async () => {
      fireEvent.submit(form!);
      await Promise.resolve();
    });

    expect(onAddItem).toHaveBeenCalledWith('Bread', 'Familie', undefined);
    expect(input.value).toBe('');
    expect(onReactivateItem).not.toHaveBeenCalled();
  });

  it('keeps the submit button visible after the input loses focus', async () => {
    const onAddItem = vi.fn().mockResolvedValue(undefined);

    render(
      <AddItemForm
        onAddItem={onAddItem}
        onReactivateItem={vi.fn()}
        isLoading={false}
        existingItems={[]}
      />
    );

    const input = screen.getByPlaceholderText('Voeg een item toe...') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Melk' } });
    fireEvent.blur(input);

    const submitButton = screen.getByRole('button', { name: 'Voeg toe (Melk)' });
    expect(submitButton).toHaveTextContent('Voeg toe');

    await act(async () => {
      fireEvent.click(submitButton);
      await Promise.resolve();
    });

    expect(onAddItem).toHaveBeenCalledWith('Melk', 'Familie', undefined);
  });

  it('submits notes when provided', async () => {
    const onAddItem = vi.fn().mockResolvedValue(undefined);
    const onReactivateItem = vi.fn();

    render(
      <AddItemForm
        onAddItem={onAddItem}
        onReactivateItem={onReactivateItem}
        isLoading={false}
        existingItems={[]}
      />
    );

    fireEvent.change(screen.getByPlaceholderText('Voeg een item toe...'), {
      target: { value: 'Melk' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Meer details/i }));
    fireEvent.change(screen.getByLabelText('Notitie (optioneel)'), {
      target: { value: '  Halfvolle melk  ' },
    });

    const form = screen.getByPlaceholderText('Voeg een item toe...').closest('form');
    await act(async () => {
      fireEvent.submit(form!);
      await Promise.resolve();
    });

    expect(onAddItem).toHaveBeenCalledWith('Melk', 'Familie', { notes: 'Halfvolle melk' });
  });

  it('submits quantity and unit when provided', async () => {
    const onAddItem = vi.fn().mockResolvedValue(undefined);
    const onReactivateItem = vi.fn();

    render(
      <AddItemForm
        onAddItem={onAddItem}
        onReactivateItem={onReactivateItem}
        isLoading={false}
        existingItems={[]}
      />
    );

    fireEvent.change(screen.getByPlaceholderText('Voeg een item toe...'), {
      target: { value: 'Melk' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Meer details/i }));
    fireEvent.change(screen.getByLabelText('Aantal (optioneel)'), {
      target: { value: ' 2 ' },
    });
    fireEvent.change(screen.getByLabelText('Eenheid (optioneel)'), {
      target: { value: ' L ' },
    });

    const form = screen.getByPlaceholderText('Voeg een item toe...').closest('form');
    await act(async () => {
      fireEvent.submit(form!);
      await Promise.resolve();
    });

    expect(onAddItem).toHaveBeenCalledWith('Melk', 'Familie', {
      quantity: '2',
      unit: 'L',
    });
  });

  it('hides the Enter hint on touch devices without a hover-capable pointer', () => {
    render(
      <AddItemForm
        onAddItem={vi.fn()}
        onReactivateItem={vi.fn()}
        isLoading={false}
        existingItems={[]}
      />
    );

    fireEvent.change(screen.getByPlaceholderText('Voeg een item toe...'), {
      target: { value: 'Melk' },
    });

    expect(screen.queryByText(/Druk op Enter/)).not.toBeInTheDocument();
  });

  it('shows the Enter hint when a precise pointer with hover is available', () => {
    vi.stubGlobal('matchMedia', vi.fn().mockImplementation((query: string) => ({
      matches: true,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      onchange: null,
      dispatchEvent: vi.fn(),
    })));

    render(
      <AddItemForm
        onAddItem={vi.fn()}
        onReactivateItem={vi.fn()}
        isLoading={false}
        existingItems={[]}
      />
    );

    fireEvent.change(screen.getByPlaceholderText('Voeg een item toe...'), {
      target: { value: 'Melk' },
    });

    expect(screen.getByText('Druk op Enter om "Melk" toe te voegen')).toBeInTheDocument();
  });
});
