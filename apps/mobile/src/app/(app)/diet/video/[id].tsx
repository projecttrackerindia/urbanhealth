import { View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Ellipse, Path } from 'react-native-svg';
import { useDietPlan, useDietVideo } from '@/api/hooks';
import { Gradient } from '@/components/Gradient';
import { Icon } from '@/components/Icon';
import { BackButton, Screen } from '@/components/Screen';
import { ErrorState, SkeletonList } from '@/components/states';
import { Txt } from '@/components/Txt';
import { Badge, Button, Card, IconButton, Row } from '@/components/ui';
import { openYouTube } from '@/lib/links';
import { colors, radius } from '@/theme/tokens';
import { t } from '@/strings';

export default function DietVideoScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useDietVideo(id);
  const plan = useDietPlan();
  const insets = useSafeAreaInsets();
  const v = q.data;
  const allMeals = (plan.data?.week ?? []).flatMap((d) => d.meals).filter((m) => m.videoId && m.videoId !== id);
  const upNext = allMeals[0];
  const minutes = v ? Math.max(1, Math.round(v.durationSec / 60)) : 0;

  const header = (
    <View style={{ height: 330, borderBottomLeftRadius: radius.header, borderBottomRightRadius: radius.header, overflow: 'hidden' }}>
      <Gradient name="forest" style={{ flex: 1, paddingTop: insets.top + 12, paddingHorizontal: 16 }}>
        <Svg width={390} height={330} viewBox="0 0 390 330" style={{ position: 'absolute', alignSelf: 'center', top: 0 }} accessibilityRole="image" accessibilityLabel="Video still: a bowl of prepared food">
          <Circle cx={195} cy={170} r={130} fill="#FFFFFF" fillOpacity={0.05} />
          <Circle cx={195} cy={170} r={96} fill="none" stroke="#FFFFFF" strokeOpacity={0.14} strokeDasharray="2 7" />
          <Ellipse cx={195} cy={262} rx={92} ry={11} fill="#000000" fillOpacity={0.4} />
          <Circle cx={150} cy={158} r={22} fill="#FF8A1F" /><Circle cx={196} cy={150} r={26} fill="#2FBF74" /><Circle cx={242} cy={160} r={20} fill="#FFD27A" />
          <Path d="M100 166h190a95 95 0 0 1-190 0z" fill="#F2FBF6" />
          <Path d="M100 166h190" stroke="#FFFFFF" strokeWidth={8} strokeLinecap="round" />
        </Svg>
        <Row justify="space-between">
          <BackButton fallback="/diet" variant="glass" label="Back to your plan" />
          <Badge label="Meal prep · Week 1" tone="glass" />
        </Row>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingTop: 30 }}>
          <IconButton icon="play" label={`${t.diet.playOnYouTube}: ${v?.title ?? ''}`} size={64} onPress={() => v && openYouTube(v)} testID="play" />
        </View>
        <Row gap={10} style={{ paddingBottom: 16 }}>
          <Txt v="caption" w={700} c="#FFFFFF">0:00</Txt>
          <View style={{ flex: 1, height: 5, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.3)' }} />
          <Txt v="caption" w={700} c="#FFFFFF">{v ? `${minutes}:00` : ''}</Txt>
        </Row>
      </Gradient>
    </View>
  );

  return (
    <Screen header={header} testID="diet-video"
      footer={<View style={{ gap: 8 }}>
        <Button title={t.diet.playOnYouTube} variant="green" icon="play" onPress={() => v && openYouTube(v)} disabled={!v} testID="open-youtube" />
        {plan.data?.dietitian ? <Button title={t.diet.bookDietitian} size="md" onPress={() => router.push({ pathname: '/provider/[id]', params: { id: plan.data!.dietitian!.id, mode: 'video' } })} /> : null}
      </View>}>
      {q.isPending ? <SkeletonList count={2} avatar={false} /> : q.isError || !v ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : (
        <>
          <View style={{ gap: 8 }}>
            <Txt v="h3" accessibilityRole="header">{v.title}</Txt>
            <Row gap={8} wrap>
              <Badge label={t.diet.minVideo(minutes)} tone="orange" />
              {v.cookMinutes ? <Badge label={t.diet.cooking(v.cookMinutes)} tone="blue" /> : null}
              {v.coversDays && v.coversDays > 1 ? <Badge label={t.diet.covers(v.coversDays)} tone="green" /> : null}
            </Row>
          </View>
          <Card elevated style={{ paddingVertical: 6, paddingHorizontal: 16 }} accessibilityLabel={t.diet.steps}>
            {v.steps.map((s, i) => (
              <Row key={s} gap={12} style={{ minHeight: 52, borderBottomWidth: i < v.steps.length - 1 ? 1 : 0, borderBottomColor: colors.divider }}>
                <Gradient name="green" style={{ width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' }}>
                  <Txt v="small" w={800} c="#FFFFFF">{String(i + 1)}</Txt>
                </Gradient>
                <Txt v="bodyRegular" w={700} style={{ flex: 1 }}>{s}</Txt>
              </Row>
            ))}
          </Card>
          {upNext ? (
            <Card onPress={() => router.replace(`/diet/video/${upNext.videoId}`)} accessibilityLabel={`${t.diet.upNext}: ${upNext.dish}`} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12, borderRadius: 22 }}>
              <View style={{ flex: 1 }}>
                <Txt v="overline" c={colors.mutedSoft} style={{ letterSpacing: 1.2 }}>{t.diet.upNext.toUpperCase()}</Txt>
                <Txt v="bodyRegular" w={800}>{upNext.dish}</Txt>
              </View>
              <Row gap={4}><Icon name="play" size={14} color={colors.greenInk} /><Txt v="small" w={800} c={colors.greenInk}>{upNext.videoMinutes} min</Txt></Row>
            </Card>
          ) : null}
        </>
      )}
    </Screen>
  );
}
