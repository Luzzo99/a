import {
  Bot,
  Brain,
  CalendarRange,
  ChartNoAxesColumn,
  CodeXml,
  FileText,
  House,
  Monitor,
  Search,
  ShieldCheck,
  Sparkles,
  Wallet,
  type LucideIcon,
} from '@/components/icons';
import { StyleSheet, View } from 'react-native';
import { colors, radius } from '@/theme';

const ICONS: Record<string, LucideIcon> = {
  personal: Sparkles,
  research: Search,
  coding: CodeXml,
  computer: Monitor,
  finance: Wallet,
  planning: CalendarRange,
  documents: FileText,
  data: ChartNoAxesColumn,
  memory: Brain,
  smart_home: House,
  security: ShieldCheck,
};

export function AgentIcon({ agentId, size = 40 }: { agentId: string; size?: number }) {
  const Icon = ICONS[agentId] ?? Bot;
  return (
    <View style={[styles.icon, { width: size, height: size }]}>
      <Icon size={size * 0.5} color={colors.cyan} />
    </View>
  );
}

const styles = StyleSheet.create({
  icon: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    backgroundColor: colors.accentSoft,
  },
});
