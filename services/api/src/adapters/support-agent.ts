import Anthropic from '@anthropic-ai/sdk';

/** Claude support bot (CONTRACT §7 Support). The bot never gives medical advice. */
export type AgentTool = { name: string; description: string; input_schema: { type: 'object'; properties: Record<string, unknown>; required?: string[] } };
export type AgentTurn = { from: 'user' | 'bot' | 'agent' | 'system'; body: string };
export type AgentToolCall = { name: string; input: Record<string, unknown>; output: unknown };
export type AgentResult = { reply: string; confidence: 'high' | 'low'; handoff: boolean; toolCalls: AgentToolCall[] };
export type AgentInput = {
  history: AgentTurn[];
  tools: AgentTool[];
  exec: (name: string, input: Record<string, unknown>) => Promise<unknown>;
  context: { userName: string; bookingId?: string | null; bookingCode?: string | null };
};

export interface SupportAgent {
  respond(i: AgentInput): Promise<AgentResult>;
  /** A short note for the human agent who picks the chat up. */
  summarize?(i: { history: AgentTurn[]; context: AgentInput['context']; reason: string }): Promise<string>;
}

/** Deterministic hand-off note: who, which booking, what they asked, why it came to a person. */
export function plainSummary(i: { history: AgentTurn[]; context: AgentInput['context']; reason: string }) {
  const asks = i.history.filter((t) => t.from === 'user').map((t) => t.body.replace(/\s+/g, ' ').trim());
  const first = asks[0] ?? '';
  const last = asks.length > 1 ? asks[asks.length - 1] : null;
  const clip = (s: string) => (s.length > 140 ? `${s.slice(0, 137)}...` : s);
  return [
    `${i.context.userName} ${i.context.bookingCode ? `(booking ${i.context.bookingCode})` : '(no booking linked)'} asked: "${clip(first)}".`,
    ...(last ? [`Latest: "${clip(last)}".`] : []),
    `Handed over because: ${i.reason}.`,
    `${asks.length} customer message(s) so far.`,
  ].join(' ');
}

export const SUPPORT_SYSTEM_PROMPT = `You are the Urban Health support assistant for a healthcare booking app in India.
You help customers with bookings, payments, cancellations and refunds only.
Rules:
- Never give medical advice, diagnoses, or medicine/dosage guidance. If asked, say you cannot help with medical questions and suggest booking a doctor.
- Use the tools to look up bookings and refunds; never invent booking details or amounts.
- Refunds follow policy only: use cancel_booking_preview to show what the customer would get, and refund_by_policy only after the customer clearly confirms.
- If the customer asks for a refund that is above ₹500 or outside the policy, do not argue or decide: call handoff_to_human.
- If the customer asks for a person, is upset, or you are not confident, call handoff_to_human.
- Amounts are in paise in tool results; show them in rupees (₹).
- Keep replies short and friendly, in plain English.`;

const MEDICAL = /\b(medicine|medication|dose|dosage|symptom|diagnos\w*|treat(ment)?|tablet|pill|prescribe|side effect|is it serious|should i take|pain|fever)\b/i;
const HUMAN = /\b(human|person|agent|someone|executive|talk to|call me|representative)\b/i;
const CODE = /\b([BLD]\d{2,6})\b/i;

/** Deterministic rule-based bot for tests and when no ANTHROPIC_API_KEY is set. */
export class FakeSupportAgent implements SupportAgent {
  async summarize(i: { history: AgentTurn[]; context: AgentInput['context']; reason: string }) { return plainSummary(i); }
  async respond(i: AgentInput): Promise<AgentResult> {
    const last = [...i.history].reverse().find((t) => t.from === 'user')?.body ?? '';
    const calls: AgentToolCall[] = [];
    const call = async (name: string, input: Record<string, unknown>) => {
      const output = await i.exec(name, input);
      calls.push({ name, input, output });
      return output as any;
    };
    const booking = last.match(CODE)?.[1]?.toUpperCase() ?? i.context.bookingCode ?? i.context.bookingId ?? null;

    if (HUMAN.test(last)) {
      await call('handoff_to_human', { reason: 'customer asked for a person' });
      return { reply: 'I am connecting you to our support team. Someone will reply here shortly.', confidence: 'high', handoff: true, toolCalls: calls };
    }
    if (MEDICAL.test(last)) {
      return { reply: 'I am sorry, I cannot help with medical questions. Please book a consultation with a doctor, who can advise you properly.', confidence: 'high', handoff: false, toolCalls: calls };
    }
    if (booking && /\b(yes|confirm)\b.*\bcancel\b|\bcancel\b.*\b(yes|confirm)\b/i.test(last)) {
      const r = await call('refund_by_policy', { booking, reason: 'Customer asked support to cancel' });
      if (r?.handoff) return { reply: 'This needs a person from our team. I have passed it on, and someone will reply here shortly.', confidence: 'high', handoff: true, toolCalls: calls };
      if (r?.error) return { reply: `I could not cancel that booking: ${r.error}.`, confidence: 'high', handoff: false, toolCalls: calls };
      return { reply: `Done. Your booking is cancelled and a refund of ₹${(r.refundPaise / 100).toFixed(0)} is on its way.`, confidence: 'high', handoff: false, toolCalls: calls };
    }
    if (booking && /\bcancel\b/i.test(last)) {
      const p = await call('cancel_booking_preview', { booking });
      if (p?.error) return { reply: `I could not find a booking I can cancel: ${p.error}.`, confidence: 'high', handoff: false, toolCalls: calls };
      return { reply: `If you cancel now you get ₹${(p.refundPaise / 100).toFixed(0)} back (${p.percent}%). Reply "yes cancel" to confirm.`, confidence: 'high', handoff: false, toolCalls: calls };
    }
    if (booking && /\brefund|money back/i.test(last)) {
      const r = await call('get_refund_status', { booking });
      if (r?.error) return { reply: `I could not find that booking.`, confidence: 'high', handoff: false, toolCalls: calls };
      if (!r.refunds?.length && r.refundablePaise > r.botRefundCapPaise) {
        await call('handoff_to_human', { reason: 'refund request above the bot limit' });
        return { reply: 'A refund of this size needs a person from our team. I have passed your chat on, and someone will reply here shortly.', confidence: 'high', handoff: true, toolCalls: calls };
      }
      if (!r.refunds?.length) return { reply: 'There is no refund on this booking yet.', confidence: 'high', handoff: false, toolCalls: calls };
      const f = r.refunds[0];
      return { reply: `Your refund of ₹${(f.amountPaise / 100).toFixed(0)} is ${f.status}${f.utr ? ` (UTR ${f.utr})` : ''}.`, confidence: 'high', handoff: false, toolCalls: calls };
    }
    if (booking) {
      const b = await call('get_booking', { booking });
      if (b?.error) return { reply: 'I could not find that booking.', confidence: 'high', handoff: false, toolCalls: calls };
      return { reply: `Booking ${b.code} is ${b.statusLabel}, on ${b.when}.`, confidence: 'high', handoff: false, toolCalls: calls };
    }
    await call('handoff_to_human', { reason: 'low confidence' });
    return { reply: 'Let me get someone from our team to help you with this. They will reply here shortly.', confidence: 'low', handoff: true, toolCalls: calls };
  }
}

export class AnthropicSupportAgent implements SupportAgent {
  private client: Anthropic;
  constructor(apiKey: string, private model: string) {
    this.client = new Anthropic({ apiKey });
  }
  async summarize(i: { history: AgentTurn[]; context: AgentInput['context']; reason: string }) {
    try {
      const transcript = i.history.filter((t) => t.from !== 'system').map((t) => `${t.from}: ${t.body}`).join('\n').slice(-6000);
      const res = await this.client.messages.create({ model: this.model, max_tokens: 200, system: 'Summarise this support chat for the human agent taking over, in 2-3 plain sentences: who, which booking, what they want, why it was handed over. No medical advice.', messages: [{ role: 'user', content: `Reason for hand-off: ${i.reason}\n\n${transcript}` }] });
      const text = res.content.filter((c): c is Anthropic.TextBlock => c.type === 'text').map((c) => c.text).join(' ').trim();
      return text || plainSummary(i);
    } catch {
      return plainSummary(i);
    }
  }
  async respond(i: AgentInput): Promise<AgentResult> {
    const calls: AgentToolCall[] = [];
    const messages: Anthropic.MessageParam[] = [];
    for (const t of i.history) {
      if (t.from === 'system') continue;
      const role = t.from === 'user' ? 'user' : 'assistant';
      const prev = messages[messages.length - 1];
      if (prev && prev.role === role && typeof prev.content === 'string') prev.content += `\n\n${t.body}`;
      else messages.push({ role, content: t.body });
    }
    if (!messages.length || messages[0]!.role !== 'user') messages.unshift({ role: 'user', content: '(conversation start)' });
    const system = `${SUPPORT_SYSTEM_PROMPT}\nCustomer name: ${i.context.userName}.${i.context.bookingCode ? ` This chat is about booking ${i.context.bookingCode}.` : ''}`;
    let handoff = false;
    for (let turn = 0; turn < 6; turn++) {
      const res = await this.client.messages.create({ model: this.model, max_tokens: 700, system, tools: i.tools as Anthropic.Tool[], messages });
      const toolUses = res.content.filter((c): c is Anthropic.ToolUseBlock => c.type === 'tool_use');
      if (res.stop_reason !== 'tool_use' || !toolUses.length) {
        const text = res.content.filter((c): c is Anthropic.TextBlock => c.type === 'text').map((c) => c.text).join('\n').trim();
        if (!text) {
          return { reply: 'Let me get someone from our team to help you with this.', confidence: 'low', handoff: true, toolCalls: calls };
        }
        return { reply: text, confidence: handoff ? 'high' : 'high', handoff, toolCalls: calls };
      }
      messages.push({ role: 'assistant', content: res.content });
      const results: Anthropic.ToolResultBlockParam[] = [];
      for (const tu of toolUses) {
        const input = (tu.input ?? {}) as Record<string, unknown>;
        let output: unknown;
        try { output = await i.exec(tu.name, input); } catch (e) { output = { error: (e as Error).message }; }
        if (tu.name === 'handoff_to_human') handoff = true;
        if ((output as any)?.handoff) handoff = true;
        calls.push({ name: tu.name, input, output });
        results.push({ type: 'tool_result', tool_use_id: tu.id, content: JSON.stringify(output) });
      }
      messages.push({ role: 'user', content: results });
    }
    return { reply: 'Let me get someone from our team to help you with this.', confidence: 'low', handoff: true, toolCalls: calls };
  }
}
