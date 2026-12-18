import { Icon } from '@/components/Icon';
import { Screen, TitleHeader } from '@/components/Screen';
import { Txt } from '@/components/Txt';
import { Card, Row } from '@/components/ui';
import { colors } from '@/theme/tokens';
import { t } from '@/strings';

export default function Language() {
  return (
    <Screen header={<TitleHeader title={t.profile.language} fallback="/profile" />}>
      <Card elevated accessibilityLabel={`${t.profile.english}, selected`}>
        <Row justify="space-between"><Txt v="body" w={800}>{t.profile.english}</Txt><Icon name="check" color={colors.blue} /></Row>
      </Card>
      {['മലയാളം (Malayalam)', 'ಕನ್ನಡ (Kannada)', 'हिन्दी (Hindi)', 'தமிழ் (Tamil)'].map((l) => (
        <Card key={l} style={{ opacity: 0.55 }}><Txt v="body">{l}</Txt></Card>
      ))}
      <Txt v="caption" c={colors.mutedSoft} align="center">{t.profile.languageNote}</Txt>
    </Screen>
  );
}
