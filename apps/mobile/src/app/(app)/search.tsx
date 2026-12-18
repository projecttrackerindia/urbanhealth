import { useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, ScrollView, TextInput, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useSearch, useSpecialties } from '@/api/hooks';
import type { Gender, SearchSort } from '@/api/types';
import { Icon } from '@/components/Icon';
import { BackButton, GradientHeader } from '@/components/Screen';
import { Sheet } from '@/components/Sheet';
import { EmptyState, ErrorState, OfflineBanner, SkeletonList } from '@/components/states';
import { Txt } from '@/components/Txt';
import { Button, Chip, IconButton, Row } from '@/components/ui';
import { ProviderCard } from '@/features/ProviderCard';
import { FEE_STEPS, LANGUAGES, SORTS, activeFilterCount, chipModels, clearFilters, defaultFilters, toSearchParams, toggleMode, toggleToday, type Filters } from '@/features/search/filters';
import { rupees } from '@/lib/format';
import { useDebounced } from '@/lib/useDebounced';
import { colors, fonts, noOutline } from '@/theme/tokens';
import { t } from '@/strings';

type Menu = 'specialty' | 'fee' | 'language' | 'gender' | 'sort' | null;

export default function Search() {
  const p = useLocalSearchParams<{ q?: string; type?: string; specialty?: string; mode?: string }>();
  const [f, setF] = useState<Filters>(() => defaultFilters({
    q: p.q ?? '', type: p.type === 'diet' ? 'diet' : 'doctor', specialty: p.specialty || undefined,
    mode: p.mode === 'video' || p.mode === 'clinic' ? p.mode : undefined,
  }));
  const [menu, setMenu] = useState<Menu>(null);
  const q = useDebounced(f.q, 350);
  const params = useMemo(() => toSearchParams({ ...f, q }), [f, q]);
  const search = useSearch(params);
  const specialties = useSpecialties();
  const specName = specialties.data?.find((s) => s.slug === f.specialty)?.name;
  const items = (search.data?.pages ?? []).flatMap((pg) => pg.items).flatMap((r) => (r.kind === 'provider' ? [r.provider] : []));
  const total = search.data?.pages[0]?.total ?? 0;
  const count = activeFilterCount(f);

  const onChip = (key: string) => {
    if (key === 'today') setF(toggleToday);
    else if (key === 'video' || key === 'clinic') setF((x) => toggleMode(x, key));
    else setMenu(key as Menu);
  };
  const pick = (patch: Partial<Filters>) => { setF((x) => ({ ...x, ...patch })); setMenu(null); };

  const header = (
    <GradientHeader round={32} style={{ paddingBottom: 16, gap: 12 }}>
      <Row gap={10}>
        <BackButton fallback="/" />
        <View style={{ flex: 1, height: 46, paddingHorizontal: 14, borderRadius: 16, backgroundColor: '#FFFFFF', flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Icon name="search" color={colors.mutedSoft} size={18} />
          <TextInput value={f.q} onChangeText={(v) => setF((x) => ({ ...x, q: v }))} placeholder={f.type === 'diet' ? t.search.dietPlaceholder : t.search.placeholder}
            placeholderTextColor={colors.faint} accessibilityLabel={t.search.placeholder} returnKeyType="search" autoFocus={!p.specialty && !p.q && p.type !== 'diet'} testID="search-input"
            style={[{ flex: 1, height: 44, fontFamily: fonts.bold, fontSize: 15, color: colors.navy }, noOutline]} />
          {f.q ? <IconButton icon="x" label="Clear search" variant="muted" size={32} onPress={() => setF((x) => ({ ...x, q: '' }))} /> : null}
        </View>
      </Row>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingRight: 16 }} style={{ marginHorizontal: -16, paddingLeft: 16 }} testID="filter-chips">
        {chipModels(f, specName).map((c) => (
          <Chip key={c.key} tone="onDark" label={c.kind === 'menu' ? `${c.label} ▾` : c.label} selected={c.selected} onPress={() => onChip(c.key)} testID={`chip-${c.key}`} accessibilityLabel={c.label} />
        ))}
      </ScrollView>
    </GradientHeader>
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <StatusBar style="light" />
      {header}
      <OfflineBanner />
      <FlatList
        data={items}
        keyExtractor={(x) => x.id}
        renderItem={({ item }) => <ProviderCard p={item} />}
        contentContainerStyle={{ padding: 14, gap: 10, paddingBottom: 40, flexGrow: 1 }}
        keyboardShouldPersistTaps="handled"
        onEndReachedThreshold={0.4}
        onEndReached={() => { if (search.hasNextPage && !search.isFetchingNextPage) search.fetchNextPage(); }}
        refreshControl={<RefreshControl refreshing={search.isRefetching && !search.isFetchingNextPage} onRefresh={() => { search.refetch(); }} tintColor={colors.blue} />}
        ListHeaderComponent={search.data ? (
          <Row justify="space-between" style={{ paddingHorizontal: 4 }}>
            <Txt v="small" w={700} c={colors.muted} accessibilityLiveRegion="polite" testID="result-count">{t.search.count(total, f.availableToday)}</Txt>
            {count > 0 ? <Button title={t.search.clear} variant="ghost" size="sm" onPress={() => setF(clearFilters)} style={{ marginRight: -14 }} testID="clear-filters" /> : null}
          </Row>
        ) : undefined}
        ListEmptyComponent={
          search.isPending ? <SkeletonList count={3} /> :
          search.isError ? <ErrorState error={search.error} onRetry={() => search.refetch()} /> :
          <EmptyState icon="search" title={t.search.emptyTitle} body={t.search.emptyBody} action={count > 0 ? t.search.clear : undefined} onAction={() => setF(clearFilters)} />
        }
        ListFooterComponent={search.isFetchingNextPage ? <ActivityIndicator color={colors.blue} style={{ marginVertical: 16 }} accessibilityRole="progressbar" accessibilityLabel="Loading more doctors" aria-busy /> :
          search.hasNextPage ? <Button title={t.common.loadMore} variant="white" size="sm" onPress={() => search.fetchNextPage()} /> : undefined}
      />

      <Sheet visible={menu !== null} onClose={() => setMenu(null)} title={menu ? { specialty: t.search.specialty, fee: t.search.fee, language: t.search.language, gender: t.search.gender, sort: t.search.sort }[menu] : undefined} testID="filter-sheet">
        <Row wrap gap={8}>
          {menu === 'specialty' && (<>
            <Chip tone="navy" label={t.search.any} selected={!f.specialty} onPress={() => pick({ specialty: undefined })} />
            {(specialties.data ?? []).filter((s) => s.slug !== 'dietitian').map((s) => <Chip key={s.id} tone="navy" label={s.name} selected={f.specialty === s.slug} onPress={() => pick({ specialty: s.slug })} />)}
          </>)}
          {menu === 'fee' && (<>
            <Chip tone="navy" label={t.search.anyFee} selected={!f.feeMax} onPress={() => pick({ feeMax: undefined })} />
            {FEE_STEPS.map((v) => <Chip key={v} tone="navy" label={t.search.feeUpTo(rupees(v))} selected={f.feeMax === v} onPress={() => pick({ feeMax: v })} testID={`fee-${v}`} />)}
          </>)}
          {menu === 'language' && (<>
            <Chip tone="navy" label={t.search.any} selected={!f.language} onPress={() => pick({ language: undefined })} />
            {LANGUAGES.map((l) => <Chip key={l.code} tone="navy" label={l.name} selected={f.language === l.code} onPress={() => pick({ language: l.code })} testID={`lang-${l.code}`} />)}
          </>)}
          {menu === 'gender' && (<>
            <Chip tone="navy" label={t.search.any} selected={!f.gender} onPress={() => pick({ gender: undefined })} />
            {(['female', 'male'] as Gender[]).map((g) => <Chip key={g} tone="navy" label={t.genders[g]} selected={f.gender === g} onPress={() => pick({ gender: g })} />)}
          </>)}
          {menu === 'sort' && SORTS.map((s: SearchSort) => <Chip key={s} tone="navy" label={t.search.sorts[s]} selected={f.sort === s} onPress={() => pick({ sort: s })} />)}
        </Row>
      </Sheet>
    </View>
  );
}
