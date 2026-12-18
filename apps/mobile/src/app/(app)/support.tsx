import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView, TextInput, View, type ScrollViewInstance } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import Svg, { Circle, Path } from 'react-native-svg';
import { STATUS_LABEL } from '@uh/shared';
import { api } from '@/api';
import { qk, useThread } from '@/api/hooks';
import type { SupportMessage, SupportThread } from '@/api/types';
import { Gradient } from '@/components/Gradient';
import { Icon } from '@/components/Icon';
import { BackButton, GradientHeader } from '@/components/Screen';
import { ErrorState, OfflineBanner, errorMessage } from '@/components/states';
import { Txt } from '@/components/Txt';
import { Card, Chip, IconButton, Row } from '@/components/ui';
import { rupees } from '@/lib/format';
import { colors, fonts, radius, shadows, noOutline } from '@/theme/tokens';
import { t } from '@/strings';

export default function Support() {
  const { bookingId } = useLocalSearchParams<{ bookingId?: string }>();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const [threadId, setThreadId] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [optimistic, setOptimistic] = useState<SupportMessage[]>([]);
  const scroll = useRef<ScrollViewInstance>(null);
  // The API opens a thread with the first message, so the greeting is shown locally until then.
  const [greeting] = useState<SupportMessage[]>(() => [
    { id: 'intro-0', from: 'system', body: t.support.disclaimer, at: new Date().toISOString() },
    { id: 'intro-1', from: 'bot', body: bookingId ? t.support.greetBooking : t.support.greet, at: new Date().toISOString() },
  ]);
  const thread = useThread(threadId);

  const send = useMutation({
    mutationFn: (body: string) => (threadId ? api.support.send(threadId, { body }) : api.support.create({ bookingId, message: body })),
    onMutate: (body) => setOptimistic([{ id: `tmp-${Date.now()}`, from: 'user', body, at: new Date().toISOString() }]),
    onSuccess: (th: SupportThread) => { qc.setQueryData(qk.thread(th.id), th); setThreadId(th.id); setOptimistic([]); },
    onError: () => setOptimistic([]),
  });
  const submit = (body: string) => {
    const b = body.trim();
    if (!b || send.isPending) return;
    setText('');
    send.mutate(b);
  };

  const th = thread.data;
  const messages = [...greeting, ...(th?.messages ?? []), ...optimistic];
  const human = !!th && th.status !== 'bot' && th.status !== 'resolved';
  const quick = human ? [] : t.support.quick;
  useEffect(() => { setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 50); }, [messages.length]);

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} testID="support">
      <StatusBar style="light" />
      <GradientHeader round={30} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingBottom: 16 }}>
        <BackButton fallback="/" label="Back" />
        <Svg width={44} height={44} viewBox="0 0 44 44" accessibilityElementsHidden>
          <Circle cx={22} cy={22} r={22} fill="#FFFFFF" fillOpacity={0.18} />
          <Path d="M13 16a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4v7a4 4 0 0 1-4 4h-6l-5 4v-4a3 3 0 0 1-3-3z" fill="#FFFFFF" />
        </Svg>
        <View style={{ flex: 1 }}>
          <Txt v="title" c="#FFFFFF" accessibilityRole="header">{t.support.title}</Txt>
          <Txt v="caption" c="#FFFFFF">{human ? t.support.subtitleHuman : t.support.subtitle}</Txt>
        </View>
      </GradientHeader>
      <OfflineBanner />
      <ScrollView ref={scroll} contentContainerStyle={{ padding: 14, gap: 10, flexGrow: 1 }} keyboardShouldPersistTaps="handled" accessibilityLiveRegion="polite">
        {threadId && thread.isError ? <ErrorState error={thread.error} onRetry={() => thread.refetch()} /> : null}
        {messages.map((m) => <Bubble key={m.id} m={m} />)}
        {human ? <Bubble m={{ id: 'handoff', from: 'system', body: '', at: '', meta: { etaMin: 5 } }} /> : null}
        {send.isPending ? <ActivityIndicator color={colors.blue} style={{ alignSelf: 'flex-start' }} accessibilityRole="progressbar" accessibilityLabel="Assistant is typing" aria-busy /> : null}
        {send.isError ? <Txt v="small" c={colors.red} accessibilityRole="alert">{errorMessage(send.error)}</Txt> : null}
      </ScrollView>
      <View style={{ paddingHorizontal: 14, paddingTop: 8, paddingBottom: insets.bottom + 14, gap: 10 }}>
        {quick.length ? (
          <Row wrap gap={8}>{quick.map((qr) => <Chip key={qr} label={qr} onPress={() => (qr === 'Book a doctor' ? router.push('/search') : submit(qr))} testID={`quick-${qr}`} />)}</Row>
        ) : null}
        <View style={[{ height: 56, paddingLeft: 16, paddingRight: 6, borderRadius: radius.xl, backgroundColor: '#FFFFFF', flexDirection: 'row', alignItems: 'center', gap: 10 }, shadows.tile]}>
          <TextInput value={text} onChangeText={setText} placeholder={t.support.placeholder} placeholderTextColor={colors.faint} accessibilityLabel="Message" onSubmitEditing={() => submit(text)} returnKeyType="send" testID="chat-input"
            style={[{ flex: 1, height: 44, fontFamily: fonts.medium, fontSize: 15, color: colors.navy }, noOutline]} />
          <IconButton icon="send" label={t.support.send} variant="primary" onPress={() => submit(text)} testID="chat-send" />
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

function Bubble({ m }: { m: SupportMessage }) {
  const card = m.meta?.card;
  if (card?.kind === 'refund') {
    return (
      <Card style={{ alignSelf: 'flex-start', maxWidth: '82%', gap: 4, borderRadius: 18 }}>
        <Txt v="overline" c={colors.mutedSoft} style={{ letterSpacing: 1 }}>{t.support.refundCard(card.bookingCode).toUpperCase()}</Txt>
        <Txt v="body" w={800}>{rupees(card.amountPaise)} · {card.status}</Txt>
        {card.utr ? <Txt v="caption" c={colors.mutedSoft}>{t.support.ref(card.utr)}</Txt> : null}
      </Card>
    );
  }
  if (card?.kind === 'booking') {
    return (
      <Card onPress={() => router.push(`/booking/${card.bookingId}`)} accessibilityLabel={`${t.support.openBooking}: ${card.title}`} style={{ alignSelf: 'flex-start', maxWidth: '82%', gap: 4, borderRadius: 18 }}>
        <Txt v="body" w={800}>{card.title}</Txt>
        <Txt v="caption" c={colors.mutedSoft}>{STATUS_LABEL[card.status]}</Txt>
        <Txt v="small" w={800} c={colors.blue}>{t.support.openBooking} ›</Txt>
      </Card>
    );
  }
  if (m.from === 'system') {
    if (m.meta?.etaMin) {
      return (
        <View style={{ borderRadius: 18, overflow: 'hidden' }} testID="handoff">
          <Gradient name="orangeSoft" angle="right" style={{ padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Icon name="user" color={colors.orangeInkSoft} size={22} />
            <View style={{ flex: 1 }}>
              <Txt v="bodyRegular" w={800} c={colors.orangeInkDeep}>{t.support.joinSoon(m.meta.etaMin)}</Txt>
              <Txt v="caption" c={colors.orangeInkSoft}>{t.support.joinSoonSub}</Txt>
            </View>
          </Gradient>
        </View>
      );
    }
    return <View style={{ alignSelf: 'center', paddingVertical: 6, paddingHorizontal: 12, borderRadius: 12, backgroundColor: colors.surfaceSunk, maxWidth: '90%' }}><Txt v="caption" c={colors.muted} align="center">{m.body}</Txt></View>;
  }
  if (m.from === 'user') {
    return (
      <View style={{ alignSelf: 'flex-end', maxWidth: '78%', borderRadius: 18, borderBottomRightRadius: 4, overflow: 'hidden' }}>
        <Gradient name="button" style={{ paddingVertical: 11, paddingHorizontal: 14 }}><Txt v="bodyRegular" w={500} c="#FFFFFF">{m.body}</Txt></Gradient>
      </View>
    );
  }
  return (
    <View style={[{ alignSelf: 'flex-start', maxWidth: '82%', paddingVertical: 11, paddingHorizontal: 14, borderRadius: 18, borderBottomLeftRadius: 4, backgroundColor: '#FFFFFF' }, shadows.soft]}>
      {m.from === 'agent' ? <Txt v="caption" w={800} c={colors.blue}>Urban Health team</Txt> : null}
      <Txt v="bodyRegular" w={500}>{m.body}</Txt>
    </View>
  );
}
