import { useEffect, useState, useCallback, useMemo } from 'react';
import { StyleSheet, View, ScrollView, RefreshControl, TouchableOpacity, Alert } from 'react-native';
import { Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '@/components/ui/icon';
import { useTheme } from '@/hooks/use-theme';
import { Badge } from '@/components/ui/badge';
import { SkeletonRows, SkeletonHeading } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/ui/empty-state';
import { SectionHeader } from '@/components/ui/section-header';
import { Button } from '@/components/ui/button';
import { Sheet } from '@/components/ui/sheet';
import { Banner, Fab, Field, FieldLabel, Group, ListRow } from '@/components/ui/kit';
import { useAuth } from '@/contexts/auth';
import { Spacing } from '@/constants/theme';
import * as api from '@/services/cloudflare';
import { AccountMember } from '@/services/types';
import { AccountPermissionGroup, AccountResourceGroup, MemberPolicyInput } from '@/services/cloudflare';

/** Read a resource group's scope key whether scope is an object or an array. */
function scopeKey(g: AccountResourceGroup): string | undefined {
  const s = g.scope as any;
  if (Array.isArray(s)) return s[0]?.key;
  return s?.key;
}

export default function AccountMembersScreen() {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { accountId } = useAuth();

  const [members, setMembers] = useState<AccountMember[]>([]);
  const [groups, setGroups] = useState<AccountPermissionGroup[]>([]);
  const [resourceGroups, setResourceGroups] = useState<AccountResourceGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [showInvite, setShowInvite] = useState(false);
  const [email, setEmail] = useState('');
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([]);

  const [editingMember, setEditingMember] = useState<AccountMember | null>(null);
  const [editGroupIds, setEditGroupIds] = useState<string[]>([]);

  const [filter, setFilter] = useState('');

  const errMsg = (e: any) => e?.response?.data?.errors?.[0]?.message ?? e?.message ?? 'Error';

  const fetchAll = useCallback(async () => {
    if (!accountId) { setLoading(false); return; }
    setError(null);
    try {
      const [mRes, pRes, rRes] = await Promise.allSettled([
        api.getAccountMembers(accountId),
        api.getAccountPermissionGroups(accountId, { per_page: 200 }),
        api.getAccountResourceGroups(accountId, { per_page: 50 }),
      ]);
      if (mRes.status === 'fulfilled') setMembers(mRes.value.result ?? []);
      else setError(errMsg(mRes.reason));
      if (pRes.status === 'fulfilled') setGroups(pRes.value.result ?? []);
      if (rRes.status === 'fulfilled') setResourceGroups(rRes.value.result ?? []);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [accountId]);

  useEffect(() => { fetchAll(); }, [fetchAll]);

  /** The account-wide resource group (scope key com.cloudflare.api.account.<id>). */
  const accountScope = useMemo(() => {
    if (!accountId) return undefined;
    const wanted = `com.cloudflare.api.account.${accountId}`;
    return resourceGroups.find((g) => scopeKey(g) === wanted)
      ?? resourceGroups.find((g) => scopeKey(g)?.startsWith('com.cloudflare.api.account.'))
      ?? resourceGroups[0];
  }, [resourceGroups, accountId]);

  /** Permission group ids a member currently has, flattened from their allow policies. */
  const memberGroupIds = (m: AccountMember): string[] =>
    (m.policies ?? [])
      .filter((p) => p.access === 'allow')
      .flatMap((p) => p.permission_groups.map((g) => g.id));

  const groupName = (id: string) => groups.find((g) => g.id === id)?.name ?? id;

  const canAssign = groups.length > 0 && !!accountScope;

  const toggle = (list: string[], id: string) =>
    list.includes(id) ? list.filter((r) => r !== id) : [...list, id];

  const buildPolicies = (ids: string[]): MemberPolicyInput[] => [
    {
      access: 'allow',
      permission_groups: ids.map((id) => ({ id })),
      resource_groups: [{ id: accountScope!.id }],
    },
  ];

  const openInvite = () => {
    setEmail('');
    setSelectedGroupIds([]);
    setFilter('');
    setShowInvite(true);
  };

  const submitInvite = async () => {
    if (!accountId || !canAssign) return;
    const e = email.trim();
    if (!e || selectedGroupIds.length === 0) return;
    setSaving(true);
    try {
      const res = await api.inviteAccountMemberWithPolicies(accountId, { email: e, policies: buildPolicies(selectedGroupIds) });
      if (res.result) setMembers((prev) => [...prev, res.result]);
      setShowInvite(false);
    } catch (err: any) {
      Alert.alert(t('common.error'), errMsg(err));
    } finally {
      setSaving(false);
    }
  };

  const openEdit = (member: AccountMember) => {
    setEditingMember(member);
    setEditGroupIds(memberGroupIds(member));
    setFilter('');
  };

  const submitEdit = async () => {
    if (!accountId || !editingMember || !canAssign) return;
    if (editGroupIds.length === 0) return;
    setSaving(true);
    try {
      const res = await api.updateAccountMemberPolicies(accountId, editingMember.id, buildPolicies(editGroupIds));
      if (res.result) setMembers((prev) => prev.map((m) => (m.id === editingMember.id ? res.result : m)));
      setEditingMember(null);
    } catch (err: any) {
      Alert.alert(t('common.error'), errMsg(err));
    } finally {
      setSaving(false);
    }
  };

  const removeMember = (member: AccountMember) => {
    if (!accountId) return;
    const label = member.user?.email ?? member.id;
    Alert.alert(t('account_members.remove_title'), t('account_members.remove_confirm', { email: label }), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('common.delete'),
        style: 'destructive',
        onPress: async () => {
          try {
            await api.removeAccountMember(accountId, member.id);
            setMembers((prev) => prev.filter((m) => m.id !== member.id));
          } catch (err: any) {
            Alert.alert(t('common.error'), errMsg(err));
          }
        },
      },
    ]);
  };

  /** Label a member by its permission groups, falling back to legacy roles. */
  const memberSubtitle = (m: AccountMember): string => {
    const ids = memberGroupIds(m);
    if (ids.length) return ids.map(groupName).join(', ');
    if (m.roles?.length) return m.roles.map((r) => r.name).join(', ');
    return t('account_members.no_access');
  };

  /** Multi-select permission-group list shared by the invite and edit sheets. */
  const renderGroups = (selected: string[], onToggle: (id: string) => void) => {
    const q = filter.trim().toLowerCase();
    const shown = q
      ? groups.filter((g) => (g.name ?? g.id).toLowerCase().includes(q) || (g.meta?.category ?? '').toLowerCase().includes(q))
      : groups;
    return (
      <>
        <Field
          placeholder={t('account_members.filter_permissions')}
          value={filter}
          onChangeText={setFilter}
          autoCapitalize="none"
          autoCorrect={false}
        />
        <Group style={styles.roles}>
          {shown.slice(0, 200).map((g) => (
            <ListRow
              key={g.id}
              title={g.name ?? g.id}
              subtitle={g.meta?.category}
              onPress={() => onToggle(g.id)}
              chevron={false}
              trailing={
                selected.includes(g.id)
                  ? <Icon name="check-circle" size={18} color={colors.primary} />
                  : <View style={styles.checkSpace} />
              }
            />
          ))}
        </Group>
      </>
    );
  };

  if (loading) {
    return (
      <>
        <Stack.Screen options={{ title: t('account_members.title') }} />
        <View style={{ flex: 1, backgroundColor: colors.background, padding: Spacing.lg }} accessibilityLabel={t('common.loading')}>
          <SkeletonHeading />
          <SkeletonRows count={6} />
        </View>
      </>
    );
  }

  return (
    <>
      <Stack.Screen options={{ title: t('account_members.title') }} />
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <ScrollView
          contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 96 }]}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); fetchAll(); }} tintColor={colors.primary} />}
        >
          {error && <Banner message={error} />}
          {!error && !canAssign && <Banner message={t('account_members.no_permission_groups')} />}

          <SectionHeader title={t('account_members.members')} />
          {members.length === 0 && !error ? (
            <EmptyState icon="users" title={t('account_members.no_members')} message={t('account_members.no_members_message')} />
          ) : (
            members.map((m) => (
              <Group key={m.id} style={styles.member}>
                <ListRow
                  icon="user"
                  title={m.user?.email ?? m.id}
                  subtitle={memberSubtitle(m)}
                  onPress={() => canAssign && openEdit(m)}
                  chevron={canAssign}
                  trailing={
                    <View style={styles.trailing}>
                      <Badge
                        label={t(`account_members.status_${m.status}`, { defaultValue: m.status })}
                        variant={m.status === 'accepted' ? 'success' : 'warning'}
                      />
                      <TouchableOpacity
                        onPress={() => removeMember(m)}
                        hitSlop={10}
                        accessibilityRole="button"
                        accessibilityLabel={t('common.delete')}
                      >
                        <Icon name="trash" size={16} color={colors.textTertiary} />
                      </TouchableOpacity>
                    </View>
                  }
                />
              </Group>
            ))
          )}
        </ScrollView>

        {canAssign && <Fab label={t('account_members.invite_member')} onPress={openInvite} />}
      </View>

      {/* Invite */}
      <Sheet
        visible={showInvite}
        onClose={() => setShowInvite(false)}
        title={t('account_members.invite_member')}
        footer={
          <Button
            title={t('account_members.send_invite')}
            onPress={submitInvite}
            loading={saving}
            disabled={!email.trim() || selectedGroupIds.length === 0}
          />
        }
      >
        <Field
          label={t('account_members.email')}
          placeholder="teammate@example.com"
          value={email}
          onChangeText={setEmail}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="email-address"
        />

        <FieldLabel>{t('account_members.permissions')}</FieldLabel>
        {renderGroups(selectedGroupIds, (id) => setSelectedGroupIds((prev) => toggle(prev, id)))}
      </Sheet>

      {/* Edit access */}
      <Sheet
        visible={!!editingMember}
        onClose={() => setEditingMember(null)}
        title={editingMember?.user?.email ?? t('account_members.edit_access')}
        footer={
          <Button
            title={t('common.save')}
            onPress={submitEdit}
            loading={saving}
            disabled={editGroupIds.length === 0}
          />
        }
      >
        <FieldLabel>{t('account_members.permissions')}</FieldLabel>
        {renderGroups(editGroupIds, (id) => setEditGroupIds((prev) => toggle(prev, id)))}
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: Spacing.lg },
  member: { marginBottom: Spacing.sm },
  trailing: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  roles: { marginTop: 6 },
  checkSpace: { width: 18, height: 18 },
});
