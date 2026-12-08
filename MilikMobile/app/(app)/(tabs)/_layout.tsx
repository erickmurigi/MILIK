import { Tabs } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet } from 'react-native';
import { theme } from '../../../constants/theme';

export default function HomeTabsLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown:             false,
        tabBarActiveTintColor:   theme.color.primary,
        tabBarInactiveTintColor: theme.color.textFaint,
        tabBarStyle: {
          backgroundColor: theme.color.surface,
          borderTopColor:  theme.color.border,
          borderTopWidth:  StyleSheet.hairlineWidth,
          // no fixed height: the navigator adds the device's bottom inset itself
        },
        tabBarLabelStyle: { fontSize: 10.5, fontWeight: '700', marginTop: 1 },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Home',
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="grid-outline" size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="notifications"
        options={{
          title: 'Alerts',
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="notifications-outline" size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: 'Profile',
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="person-outline" size={size} color={color} />
          ),
        }}
      />
      {/* Hide legacy stubs from tab bar */}
      <Tabs.Screen name="tenants"     options={{ href: null }} />
      <Tabs.Screen name="invoices"    options={{ href: null }} />
      <Tabs.Screen name="maintenance" options={{ href: null }} />
      <Tabs.Screen name="more"        options={{ href: null }} />
      <Tabs.Screen name="settings"    options={{ href: null }} />
    </Tabs>
  );
}
