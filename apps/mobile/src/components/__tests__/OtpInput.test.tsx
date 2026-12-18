import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { OtpInput, applyOtpInput } from '../OtpInput';

function Harness({ onComplete }: { onComplete: (c: string) => void }) {
  const [code, setCode] = useState('');
  return <OtpInput value={code} onChange={setCode} onComplete={onComplete} autoFocus={false} />;
}
const box = (i: number) => screen.getByLabelText(`Digit ${i + 1}`);

describe('applyOtpInput', () => {
  it('advances focus after a digit', () => {
    expect(applyOtpInput('', 0, '4')).toEqual({ code: '4', focus: 1 });
    expect(applyOtpInput('48', 2, '2')).toEqual({ code: '482', focus: 3 });
  });
  it('ignores non-digits', () => {
    expect(applyOtpInput('4', 1, 'a')).toEqual({ code: '4', focus: 1 });
  });
  it('replaces a digit typed over a filled box', () => {
    expect(applyOtpInput('482', 1, '89')).toEqual({ code: '492', focus: 2 });
  });
  it('fills every box from a pasted or autofilled code', () => {
    expect(applyOtpInput('', 3, '123456')).toEqual({ code: '123456', focus: 5 });
    expect(applyOtpInput('', 0, 'Your code: 654-321')).toEqual({ code: '654321', focus: 5 });
  });
  it('clears a box', () => {
    expect(applyOtpInput('482', 2, '')).toEqual({ code: '48', focus: 2 });
  });
});

describe('<OtpInput />', () => {
  it('renders 6 labelled boxes', async () => {
    await render(<Harness onComplete={jest.fn()} />);
    for (let i = 0; i < 6; i++) expect(box(i)).toBeOnTheScreen();
  });

  it('auto-advances while typing and completes on the 6th digit', async () => {
    const done = jest.fn();
    await render(<Harness onComplete={done} />);
    for (const [i, d] of ['1', '2', '3', '4', '5'].entries()) await fireEvent.changeText(box(i), d);
    expect(box(4)).toHaveDisplayValue('5');
    expect(done).not.toHaveBeenCalled();
    await fireEvent.changeText(box(5), '6');
    expect(done).toHaveBeenCalledWith('123456');
  });

  it('fills all boxes on paste', async () => {
    const done = jest.fn();
    await render(<Harness onComplete={done} />);
    await fireEvent.changeText(box(0), '123456');
    expect(box(5)).toHaveDisplayValue('6');
    expect(done).toHaveBeenCalledWith('123456');
  });

  it('typing into a later empty box fills the first empty one (no gaps)', async () => {
    await render(<Harness onComplete={jest.fn()} />);
    await fireEvent.changeText(box(3), '7');
    expect(box(0)).toHaveDisplayValue('7');
    expect(box(3)).toHaveDisplayValue('');
  });

  it('backspace on an empty box clears the previous digit', async () => {
    await render(<Harness onComplete={jest.fn()} />);
    await fireEvent.changeText(box(0), '9');
    await fireEvent.changeText(box(1), '8');
    await fireEvent(box(2), 'keyPress', { nativeEvent: { key: 'Backspace' } });
    expect(box(1)).toHaveDisplayValue('');
    expect(box(0)).toHaveDisplayValue('9');
  });
});
