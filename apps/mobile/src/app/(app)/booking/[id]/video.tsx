import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import Svg, { Circle, Path } from 'react-native-svg';
import { api, ApiError } from '@/api';
import { qk, useBooking, useConsents } from '@/api/hooks';
import { Gradient } from '@/components/Gradient';
import { Icon } from '@/components/Icon';
import { BackButton } from '@/components/Screen';
import { ErrorState, OfflineBanner, SkeletonList, errorMessage } from '@/components/states';
import { Txt } from '@/components/Txt';
import { Avatar, Badge, Button, Card, IconButton, Row } from '@/components/ui';
import { createVideoRoom, type NetworkQuality, type VideoRoom, type VideoRoomState } from '@/lib/video/VideoRoom';
import { fmtTime, minutesUntil } from '@/lib/time';
import { colors, radius, shadows } from '@/theme/tokens';
import { t } from '@/strings';

/** Placeholder surface where the real SDK renders its native video view. */
function VideoSurface({ label, big }: { label: string; big?: boolean }) {
  return (
    <View style={{ flex: 1, borderRadius: big ? 26 : 18, backgroundColor: '#162a6b', borderWidth: 1, borderColor: 'rgba(255,255,255,0.14)', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }} accessibilityRole="image" accessibilityLabel={label}>
      <Svg width={big ? 140 : 60} height={big ? 160 : 70} viewBox="0 0 140 160">
        <Circle cx={70} cy={56} r={34} fill="#3D5BC0" />
        <Path d="M10 160c0-40 27-62 60-62s60 22 60 62z" fill="#3D5BC0" />
      </Svg>
      <Txt v="caption" w={700} c={colors.onDarkMuted} style={{ position: 'absolute', left: 14, bottom: 12 }}>{label}</Txt>
    </View>
  );
}

export default function VideoConsult() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useBooking(id);
  const consents = useConsents();
  const qc = useQueryClient();
  const insets = useSafeAreaInsets();
  const room = useRef<VideoRoom | null>(null);
  const [state, setState] = useState<VideoRoomState>('idle');
  const [quality, setQuality] = useState<NetworkQuality>('good');
  const [cam, setCam] = useState(true);
  const [mic, setMic] = useState(true);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [, tick] = useState(0);
  useEffect(() => { const i = setInterval(() => tick((x) => x + 1), 15_000); return () => clearInterval(i); }, []);
  useEffect(() => () => { room.current?.leave(); }, []);

  const share = useMutation({
    mutationFn: () => api.me.setConsents({ whatsappUpdates: consents.data?.whatsappUpdates ?? true, shareReports: true }),
    onSuccess: (c) => qc.setQueryData(qk.consents, c),
  });

  const b = q.data;
  const join = async () => {
    if (!b) return;
    setJoinError(null);
    setState('connecting');
    try {
      const tok = await api.bookings.videoToken(b.id);
      const r = createVideoRoom(tok.provider, { remoteName: b.title });
      room.current = r;
      r.on((e) => {
        if (e.type === 'state') setState(e.state);
        if (e.type === 'network') setQuality(e.quality);
        if (e.type === 'error') setJoinError(e.message);
      });
      await r.join({ roomId: tok.roomId, token: tok.token, displayName: b.patient.name });
      await r.setCameraEnabled(cam);
      await r.setMicEnabled(mic);
      qc.invalidateQueries({ queryKey: qk.booking(b.id) });
    } catch (e) {
      setState('idle');
      setJoinError(e instanceof ApiError && e.code === 'room_not_open' ? t.video.notOpen(fmtTime(String(e.details.opensAt ?? b.startsAt))) : errorMessage(e));
    }
  };
  const end = async () => { await room.current?.leave(); setState('ended'); qc.invalidateQueries({ queryKey: ['bookings'] }); };
  const toggleCam = () => { setCam((v) => { room.current?.setCameraEnabled(!v); return !v; }); };
  const toggleMic = () => { setMic((v) => { room.current?.setMicEnabled(!v); return !v; }); };

  if (q.isPending) return <View style={{ flex: 1, padding: 14, paddingTop: insets.top + 60, backgroundColor: colors.bg }}><SkeletonList count={2} /></View>;
  if (q.isError || !b) return <View style={{ flex: 1, padding: 14, paddingTop: insets.top + 20, gap: 12, backgroundColor: colors.bg }}><BackButton fallback="/bookings" /><ErrorState error={q.error} onRetry={() => q.refetch()} /></View>;

  const mins = minutesUntil(b.startsAt);
  const inCall = state === 'in_call';
  const waiting = state === 'waiting' || state === 'connecting';

  if (inCall) {
    return (
      <Gradient name="video" angle="down" style={{ flex: 1, paddingTop: insets.top + 12, paddingBottom: insets.bottom + 16, paddingHorizontal: 14, gap: 12 }}>
        <StatusBar style="light" />
        <Row justify="space-between">
          <Badge label={`${t.video.inCall} · ${b.title}`} tone="glass" />
          <Badge label={quality === 'good' ? t.video.goodConnection : t.video.weakConnection} tone="glass" />
        </Row>
        <View style={{ flex: 1 }} testID="remote-video">
          <VideoSurface big label={b.title} />
          <View style={[{ position: 'absolute', right: 12, top: 12, width: 104, height: 140 }, shadows.navy]}>
            {cam ? <VideoSurface label="You" /> : <View style={{ flex: 1, borderRadius: 18, backgroundColor: colors.navy, alignItems: 'center', justifyContent: 'center' }}><Icon name="videoOff" color="#FFFFFF" /></View>}
          </View>
        </View>
        <Row justify="center" gap={16}>
          <IconButton icon={mic ? 'mic' : 'micOff'} label={mic ? t.video.mute : t.video.unmute} variant="glass" size={56} onPress={toggleMic} testID="toggle-mic" />
          <IconButton icon={cam ? 'video' : 'videoOff'} label={t.video.camera} variant="glass" size={56} onPress={toggleCam} testID="toggle-cam" />
          <IconButton icon="flip" label={t.video.flip} variant="glass" size={56} onPress={() => room.current?.switchCamera()} />
          <IconButton icon="phoneOff" label={t.video.end} variant="danger" size={56} onPress={end} testID="end-call" />
        </Row>
      </Gradient>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <StatusBar style="light" />
      <View style={{ height: 380, borderBottomLeftRadius: radius.header, borderBottomRightRadius: radius.header, overflow: 'hidden' }}>
        <Gradient name="video" style={{ flex: 1, paddingTop: insets.top + 12, paddingHorizontal: 16, paddingBottom: 16, gap: 12 }}>
          <Row justify="space-between">
            <BackButton fallback={`/booking/${b.id}`} variant="glass" label="Back to booking" />
            <Row gap={6} style={{ paddingVertical: 7, paddingHorizontal: 12, borderRadius: 14, backgroundColor: colors.glassStrong, borderWidth: 1, borderColor: colors.glassBorder }}>
              <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: quality === 'good' ? colors.greenLive : colors.orangeLight }} />
              <Txt v="caption" w={700} c="#FFFFFF">{quality === 'good' ? t.video.goodConnection : t.video.weakConnection}</Txt>
            </Row>
          </Row>
          {cam ? <VideoSurface big label={t.video.preview} /> : <View style={{ flex: 1, borderRadius: 26, backgroundColor: '#0B1B4D', alignItems: 'center', justifyContent: 'center' }}><Icon name="videoOff" color="#FFFFFF" size={32} /></View>}
          <Row gap={8}>
            <Button title={cam ? t.video.cameraOn : t.video.cameraOff} variant="white" size="sm" style={{ flex: 1 }} onPress={toggleCam} accessibilityState={{ checked: cam }} testID="pre-cam" />
            <Button title={mic ? t.video.micOn : t.video.micOff} variant="white" size="sm" style={{ flex: 1 }} onPress={toggleMic} accessibilityState={{ checked: mic }} testID="pre-mic" />
          </Row>
        </Gradient>
      </View>
      <OfflineBanner />
      <View style={{ flex: 1, padding: 14, paddingBottom: insets.bottom + 18, gap: 10 }}>
        <Card elevated style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <Avatar name={b.title} size={52} tone="photo" />
          <View style={{ flex: 1 }}>
            <Txt v="cardTitle">{b.title}</Txt>
            <Txt v="caption" c={colors.mutedSoft}>{b.subtitle.split(' · ')[0]} · {Math.round((new Date(b.endsAt).getTime() - new Date(b.startsAt).getTime()) / 60000)} min call</Txt>
          </View>
          <View style={{ paddingVertical: 8, paddingHorizontal: 10, borderRadius: 14, backgroundColor: colors.greenTint, alignItems: 'center' }} accessible accessibilityLabel={mins > 0 ? `${mins} minutes to join` : t.video.now}>
            <Txt v="cardTitle" c={colors.greenInk}>{mins > 0 ? t.video.min(mins) : t.video.now}</Txt>
            {mins > 0 ? <Txt v="caption" size={11} w={700} c={colors.greenInk}>{t.video.toJoin}</Txt> : null}
          </View>
        </Card>
        {state === 'ended' ? (
          <Card tone="green" style={{ gap: 4 }} testID="call-ended">
            <Txt v="body" w={800} c={colors.greenInkDeep}>{t.video.ended}</Txt>
            <Txt v="caption" c={colors.greenInk}>{t.video.endedSub}</Txt>
          </Card>
        ) : waiting ? (
          <Card tone="blue" style={{ gap: 4 }} testID="waiting">
            <Txt v="body" w={800} c={colors.blueDeep} accessibilityLiveRegion="polite">{t.video.waiting}</Txt>
            <Txt v="caption" c={colors.blueDeep}>{t.video.waitingSub}</Txt>
          </Card>
        ) : (
          <Button title={consents.data?.shareReports ? t.video.shared : t.video.shareReports} variant="white" size="md" icon="file" onPress={() => share.mutate()} disabled={consents.data?.shareReports} loading={share.isPending} />
        )}
        {joinError ? <Txt v="small" c={colors.red} accessibilityRole="alert" testID="join-error">{joinError}</Txt> : null}
        <Txt v="caption" w={500} c={colors.muted} align="center">{t.video.consent}</Txt>
        <View style={{ flex: 1 }} />
        {state === 'ended'
          ? <Button title={t.confirmed.view} onPress={() => router.replace(`/booking/${b.id}`)} />
          : <Button title={waiting ? t.video.joining : t.video.join} variant="green" size="lg" loading={waiting} onPress={join} style={{ borderRadius: 22, height: 60 }} testID="join-call" />}
      </View>
    </View>
  );
}
