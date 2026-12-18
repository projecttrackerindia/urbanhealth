import { Linking } from 'react-native';
import { Screen, TitleHeader } from '@/components/Screen';
import { Txt } from '@/components/Txt';
import { Button, Card } from '@/components/ui';
import { colors } from '@/theme/tokens';
import { t } from '@/strings';

export default function Legal() {
  return (
    <Screen header={<TitleHeader title={t.legal.title} fallback="/profile" />}>
      <Card elevated style={{ gap: 10 }}>
        {t.legal.body.map((p) => <Txt key={p} v="bodyRegular" c={colors.muted}>{p}</Txt>)}
      </Card>
      <Button title={`Read the full ${t.common.privacy}`} variant="white" size="md" onPress={() => Linking.openURL('https://urbanhealth.in/privacy')} />
      <Button title={`Read the ${t.common.terms}`} variant="white" size="md" onPress={() => Linking.openURL('https://urbanhealth.in/terms')} />
    </Screen>
  );
}
