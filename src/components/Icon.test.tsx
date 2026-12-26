import { render, screen } from '@testing-library/react';
import { Icon } from './Icon';

describe('Icon', () => {
  it('is hidden from screen readers when there is no label', () => {
    const { container } = render(<Icon name="home" />);
    const svg = container.querySelector('svg');
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg).not.toHaveAttribute('role');
    expect(svg).toHaveAttribute('fill', 'none');
  });

  it('has a name when it stands alone', () => {
    render(<Icon name="crown" label="Place 1" filled size={32} />);
    const icon = screen.getByRole('img', { name: 'Place 1' });
    expect(icon).not.toHaveAttribute('aria-hidden');
    expect(icon).toHaveAttribute('fill', 'currentColor');
    expect(icon).toHaveAttribute('width', '32');
  });
});
