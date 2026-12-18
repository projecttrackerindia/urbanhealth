import { render, screen } from '@testing-library/react-native';
import { QuoteCard, localQuote } from '../QuoteCard';

describe('localQuote (shared money.quote)', () => {
  it('online: fee + ₹19 platform fee', () => {
    expect(localQuote(50000, 'online')).toEqual({ feePaise: 50000, platformFeePaise: 1900, discountPaise: 0, totalPaise: 51900, freeFollowUp: false });
  });
  it('pay at clinic: no platform fee', () => {
    expect(localQuote(50000, 'at_clinic').totalPaise).toBe(50000);
  });
  it('free follow-up: everything is zero', () => {
    expect(localQuote(50000, 'online', true)).toEqual({ feePaise: 0, platformFeePaise: 0, discountPaise: 0, totalPaise: 0, freeFollowUp: true });
  });
});

describe('<QuoteCard />', () => {
  it('lists the fee, platform fee and total', async () => {
    await render(<QuoteCard q={localQuote(60000, 'online')} />);
    expect(screen.getByText('Consult fee')).toBeOnTheScreen();
    expect(screen.getByText('₹600')).toBeOnTheScreen();
    expect(screen.getByText('Platform fee')).toBeOnTheScreen();
    expect(screen.getByText('₹19')).toBeOnTheScreen();
    expect(screen.getByLabelText('Total ₹619')).toBeOnTheScreen();
  });
  it('hides the platform fee when paying at the clinic', async () => {
    await render(<QuoteCard q={localQuote(60000, 'at_clinic')} />);
    expect(screen.queryByText('Platform fee')).not.toBeOnTheScreen();
    expect(screen.getByLabelText('Total ₹600')).toBeOnTheScreen();
  });
  it('shows the free follow-up banner', async () => {
    await render(<QuoteCard q={localQuote(60000, 'online', true)} />);
    expect(screen.getByText('Free follow-up')).toBeOnTheScreen();
    expect(screen.getByTestId('quote-total')).toHaveTextContent('₹0');
  });
});
