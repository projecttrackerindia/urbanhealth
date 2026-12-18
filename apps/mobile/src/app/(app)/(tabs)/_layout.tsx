import React from 'react';
import { Tabs } from 'expo-router/js-tabs';
import { TabBar } from '@/components/TabBar';
import { t } from '@/strings';

export default function TabsLayout() {
  return (
    <Tabs screenOptions={{ headerShown: false }} tabBar={(props) => <TabBar {...(props as any)} />}>
      <Tabs.Screen name="index" options={{ title: t.tabs.home }} />
      <Tabs.Screen name="bookings" options={{ title: t.tabs.bookings }} />
      <Tabs.Screen name="diet" options={{ title: t.tabs.diet }} />
      <Tabs.Screen name="reports" options={{ title: t.tabs.reports }} />
      <Tabs.Screen name="profile" options={{ title: t.tabs.profile }} />
    </Tabs>
  );
}
