import { useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { goBack } from '@/lib/links';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import Svg, { Circle, Ellipse, Path } from 'react-native-svg';
import { api } from '@/api';
import { qk } from '@/api/hooks';
import type { DietGoal, DietPreference, DietType } from '@/api/types';
import { useAuth } from '@/auth/store';
import { Icon } from '@/components/Icon';
import { BackButton, GradientHeader, Screen } from '@/components/Screen';
import { Sheet } from '@/components/Sheet';
import { errorMessage } from '@/components/states';
import { Txt } from '@/components/Txt';
import { Button, Card, Chip, Overline, Row } from '@/components/ui';
import { colors, radius } from '@/theme/tokens';
import { t } from '@/strings';

const GOALS: DietGoal[] = ['stay_healthy', 'manage_sugar', 'lose_weight', 'heart_care'];
const TYPES: DietType[] = ['veg', 'egg', 'nonveg', 'vegan', 'jain'];
const REGIONS = ['Kochi, Kerala', 'Bengaluru, Karnataka', 'Chennai, Tamil Nadu', 'Thiruvananthapuram, Kerala', 'Kozhikode, Kerala'];

function Bowl() {
  return (
    <Svg width={150} height={150} viewBox="0 0 170 170" style={{ position: 'absolute', right: -14, top: 34 }} pointerEvents="none" accessibilityElementsHidden>
      <Circle cx={85} cy={85} r={82} fill="#FFFFFF" fillOpacity={0.1} />
      <Ellipse cx={85} cy={146} rx={50} ry={7} fill="#02331A" fillOpacity={0.45} />
      <Path d="M60 80c-6-22 8-40 26-44-2 18-8 34-26 44z" fill="#6FE3A5" />
      <Path d="M92 78c4-20 22-30 38-26-6 16-20 26-38 26z" fill={colors.orangeLight} />
      <Circle cx={76} cy={74} r={13} fill={colors.orange} />
      <Path d="M30 82h110a55 55 0 0 1-110 0z" fill="#F2FBF6" />
      <Path d="M30 82h110" stroke="#FFFFFF" strokeWidth={6} strokeLinecap="round" />
    </Svg>
  );
}

export function DietPreferencesForm({ initial, inTab }: { initial?: DietPreference | null; inTab?: boolean }) {
  const user = useAuth((s) => s.user);
  const qc = useQueryClient();
  const [goal, setGoal] = useState<DietGoal>(initial?.goal ?? 'manage_sugar');
  const [type, setType] = useState<DietType>(initial?.type ?? 'veg');
  // Default to the user's own city: a known region if we have one, else the city as typed in profile setup.
  const cityRegion = user?.city ? REGIONS.find((r) => r.toLowerCase().startsWith(user.city!.trim().toLowerCase())) ?? user.city.trim() : REGIONS[0];
  const [region, setRegion] = useState(initial?.region ?? cityRegion);
  const [avoid, setAvoid] = useState<string[]>(initial?.allergies ?? []);
  const [regionSheet, setRegionSheet] = useState(false);
  const save = useMutation({
    mutationFn: () => api.diet.setPreferences({ goal, type, region, allergies: avoid, mealsPerDay: 4 }),
    onSuccess: (p) => { qc.setQueryData(qk.dietPrefs, p); qc.invalidateQueries({ queryKey: qk.dietPlan }); qc.invalidateQueries({ queryKey: qk.home }); if (!inTab) goBack('/diet'); },
  });

  const header = (
    <GradientHeader gradient="greenHeader" style={{ gap: 12, paddingBottom: 22 }}>
      <Bowl />
      <Row gap={10}>
        {!inTab ? <BackButton fallback="/diet" /> : null}
        <View style={{ paddingVertical: 7, paddingHorizontal: 12, borderRadius: 14, backgroundColor: colors.glass, borderWidth: 1, borderColor: colors.glassBorder }}>
          <Txt v="caption" w={700} c="#FFFFFF">{t.diet.step}</Txt>
        </View>
      </Row>
      <View style={{ maxWidth: 230, gap: 6 }}>
        <Txt v="h2" c="#FFFFFF" accessibilityRole="header">{t.diet.title}</Txt>
        <Txt v="small" w={500} c={colors.onDarkSoft}>{t.diet.subtitle}</Txt>
      </View>
    </GradientHeader>
  );

  return (
    <Screen header={header} tabBarSpace={inTab} testID="diet-prefs"
      footer={!inTab ? <Button title={t.diet.update} onPress={() => save.mutate()} loading={save.isPending} /> : undefined}>
      <View style={{ gap: 8 }}>
        <Overline>{t.diet.goal}</Overline>
        <Row wrap gap={8}>{GOALS.map((g) => <Chip key={g} tone="green" label={goal === g ? `${t.diet.goals[g]} ✓` : t.diet.goals[g]} accessibilityLabel={t.diet.goals[g]} selected={goal === g} onPress={() => setGoal(g)} testID={`goal-${g}`} />)}</Row>
      </View>
      <View style={{ gap: 8 }}>
        <Overline>{t.diet.eat}</Overline>
        <Row wrap gap={8}>{TYPES.map((x) => <Chip key={x} tone="green" label={type === x ? `${t.diet.types[x]} ✓` : t.diet.types[x]} accessibilityLabel={t.diet.types[x]} selected={type === x} onPress={() => setType(x)} testID={`type-${x}`} />)}</Row>
      </View>
      <Card elevated style={{ flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: radius.card }}>
        <View style={{ width: 40, height: 40, borderRadius: 14, backgroundColor: colors.greenTint, alignItems: 'center', justifyContent: 'center' }}><Icon name="pin" color={colors.green} /></View>
        <View style={{ flex: 1 }}>
          <Txt v="bodyRegular" w={800}>{t.diet.region(region)}</Txt>
          <Txt v="caption" c={colors.mutedSoft}>{t.diet.regionSub}</Txt>
        </View>
        <Button title={t.common.change} variant="muted" size="sm" onPress={() => setRegionSheet(true)} />
      </Card>
      <View style={{ gap: 8 }}>
        <Overline>{t.diet.avoid}</Overline>
        <Row wrap gap={8}>
          {t.diet.allergies.map((a) => {
            const on = avoid.includes(a);
            return <Chip key={a} label={on ? `${a} ✕` : a} accessibilityLabel={`Avoid ${a}`} selected={on} onPress={() => setAvoid((s) => (on ? s.filter((x) => x !== a) : [...s, a]))} />;
          })}
        </Row>
      </View>
      {save.isError ? <Txt v="small" c={colors.red} accessibilityRole="alert">{errorMessage(save.error)}</Txt> : null}
      {inTab ? <Button title={t.diet.create} onPress={() => save.mutate()} loading={save.isPending} style={{ marginTop: 8 }} testID="create-plan" /> : null}
      <Sheet visible={regionSheet} onClose={() => setRegionSheet(false)} title="Food from">
        <Row wrap gap={8}>{[...new Set([region, ...REGIONS])].map((r) => <Chip key={r} tone="navy" label={r} selected={region === r} onPress={() => { setRegion(r); setRegionSheet(false); }} />)}</Row>
      </Sheet>
    </Screen>
  );
}
