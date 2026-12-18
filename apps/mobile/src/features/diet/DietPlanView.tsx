import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { router } from 'expo-router';
import Svg, { Circle, Ellipse, Path } from 'react-native-svg';
import type { DietDay, DietPlanRes } from '@/api/types';
import { Gradient } from '@/components/Gradient';
import { Icon } from '@/components/Icon';
import { GradientHeader, Screen } from '@/components/Screen';
import { Txt } from '@/components/Txt';
import { Avatar, Button, Card, Overline, Row } from '@/components/ui';
import { rupees } from '@/lib/format';
import { istParts } from '@/lib/time';
import { colors, radius, shadows } from '@/theme/tokens';
import { t } from '@/strings';

const DAY_KEYS: DietDay['day'][] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

export function DietPlanView({ plan, refreshing, onRefresh }: { plan: DietPlanRes; refreshing: boolean; onRefresh: () => void }) {
  const [day, setDay] = useState<DietDay['day']>(DAY_KEYS[istParts(new Date()).wd]);
  const today = plan.week.find((d) => d.day === day) ?? plan.week[0];
  const pref = plan.preference;
  const goDietitian = () => plan.dietitian && router.push({ pathname: '/provider/[id]', params: { id: plan.dietitian.id, mode: 'video' } });

  const header = (
    <GradientHeader gradient="greenHeader" style={{ gap: 12 }}>
      <Row justify="space-between">
        <Row gap={6} style={{ paddingVertical: 7, paddingHorizontal: 12, borderRadius: 14, backgroundColor: colors.glass, borderWidth: 1, borderColor: colors.glassBorder }}>
          <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: '#B8F5D2' }} />
          <Txt v="caption" w={700} c="#FFFFFF">{t.diet.planBy}</Txt>
        </Row>
        <Button title={t.diet.editPrefs} variant="white" size="sm" onPress={() => router.push('/diet/preferences')} testID="edit-prefs" />
      </Row>
      <View>
        <Txt v="h2" c="#FFFFFF" accessibilityRole="header">{t.diet.week}</Txt>
        <Txt v="small" c={colors.onDarkSoft}>{[t.diet.types[pref.type], t.diet.goals[pref.goal], pref.region.split(',')[0], plan.isSample ? t.diet.sample : null].filter(Boolean).join(' · ')}</Txt>
      </View>
      <Row gap={5}>
        {plan.week.map((d) => {
          const sel = d.day === day;
          return (
            <Pressable key={d.day} onPress={() => setDay(d.day)} accessibilityRole="tab" accessibilityState={{ selected: sel }} accessibilityLabel={t.diet.days[d.day]} testID={`diet-day-${d.day}`}
              style={[{ flex: 1, height: 48, borderRadius: 16, backgroundColor: sel ? '#FFFFFF' : 'rgba(255,255,255,0.14)', alignItems: 'center', justifyContent: 'center' }, sel && shadows.soft]}>
              <Txt v="caption" w={sel ? 800 : 700} c={sel ? colors.greenInkDeep : '#FFFFFF'}>{t.diet.days[d.day]}</Txt>
            </Pressable>
          );
        })}
      </Row>
    </GradientHeader>
  );

  return (
    <Screen header={header} tabBarSpace refreshing={refreshing} onRefresh={onRefresh} testID="diet-plan">
      {plan.mealPrep ? (
        <Pressable onPress={() => router.push(`/diet/video/${plan.mealPrep!.id}`)} accessibilityRole="button" accessibilityLabel={`${t.diet.mealPrep}. ${t.diet.watch(Math.round(plan.mealPrep.durationSec / 60))}`} testID="meal-prep"
          style={[{ borderRadius: 26 }, shadows.navy]}>
          <Gradient name="forest" style={{ height: 148, padding: 16, borderRadius: 26, overflow: 'hidden', justifyContent: 'flex-end', gap: 3 }}>
            <Svg width={170} height={148} viewBox="0 0 170 148" style={{ position: 'absolute', right: 0, top: 0 }} pointerEvents="none">
              <Circle cx={110} cy={60} r={70} fill="#FFFFFF" fillOpacity={0.06} />
              <Ellipse cx={108} cy={104} rx={44} ry={6} fill="#000000" fillOpacity={0.35} />
              <Path d="M62 56h92a46 46 0 0 1-92 0z" fill="#FFFFFF" />
              <Circle cx={90} cy={50} r={11} fill="#FF8A1F" /><Circle cx={112} cy={46} r={12} fill="#2FBF74" /><Circle cx={132} cy={51} r={9} fill="#FFD27A" />
            </Svg>
            <View style={[{ position: 'absolute', left: 16, top: 16, width: 48, height: 48, borderRadius: 24, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' }, shadows.navy]}>
              <Icon name="play" color="#0A2E1C" size={18} />
            </View>
            <Txt v="overline" c="#B8F5D2">{t.diet.watch(Math.round(plan.mealPrep.durationSec / 60)).toUpperCase()}</Txt>
            <Txt v="title" c="#FFFFFF">{t.diet.mealPrep}</Txt>
            <Txt v="caption" c={colors.onDarkMuted}>{t.diet.mealPrepSub}</Txt>
          </Gradient>
        </Pressable>
      ) : null}
      <Overline>{t.diet.todayWith}</Overline>
      <Row wrap gap={10}>
        {today.meals.map((m) => (
          <Card key={m.slot} elevated onPress={m.videoId ? () => router.push(`/diet/video/${m.videoId}`) : undefined} accessibilityLabel={`${t.diet.slots[m.slot]}: ${m.dish}`} testID={`meal-${m.slot}`}
            style={{ width: '48.4%', gap: 4, borderRadius: radius.card, padding: 12 }}>
            <Txt v="overline" c={colors.greenIcon} style={{ letterSpacing: 1.2 }}>{t.diet.slots[m.slot].toUpperCase()}</Txt>
            <Txt v="bodyRegular" w={800} numberOfLines={2}>{m.dish}</Txt>
            {m.videoMinutes ? <Txt v="caption" w={700} c={colors.greenInk}>{t.diet.video(m.videoMinutes)}</Txt> : null}
          </Card>
        ))}
      </Row>
      {plan.dietitian ? (
        <Gradient name="navy" style={[{ marginTop: 4, padding: 14, borderRadius: 26, flexDirection: 'row', alignItems: 'center', gap: 12 }, shadows.navy]}>
          <Avatar name={plan.dietitian.name} size={52} tone="blue" />
          <View style={{ flex: 1 }}>
            <Txt v="body" w={800} c="#FFFFFF">{t.diet.talk}</Txt>
            <Txt v="caption" c={colors.onDarkMuted}>{t.diet.talkSub(rupees(plan.dietitian.videoFeePaise ?? 0))}</Txt>
          </View>
          <Button title={t.diet.book} variant="orange" size="sm" onPress={goDietitian} accessibilityLabel={`${t.diet.bookDietitian} ${plan.dietitian.name}`} testID="book-dietitian" />
        </Gradient>
      ) : null}
      <Button title="See all dietitians" variant="ghost" size="sm" onPress={() => router.push({ pathname: '/search', params: { type: 'diet' } })} />
    </Screen>
  );
}
