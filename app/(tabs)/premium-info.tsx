import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';
import { ScreenContainer } from '@/components/screen-container';
import { useColors } from '@/hooks/use-colors';
import { getTrialStatus, startTrial } from '@/lib/trialUtils';
import { getCommerceStartGrant, getCommerceAnalysisDelivery, hasCommerceAnalysisStarted, markCommerceAnalysisStarted, removeCommerceStartGrant, saveCommerceAnalysisDelivery } from '@/lib/commerce-access';
import { trpc } from '@/lib/trpc';

const JOB_OPTIONS = [
  '생산직', '서비스직', '사역자', '주부',
  '학생', '프리랜서', '자영업', '무직', '기타',
];
const FAITH_OPTIONS = ['기독교', '타종교', '무교'];
const CONCERN_OPTIONS = [
  '관계', '감정 회복', '진로/일', '영성/내면',
  '가족', '자기이해', '번아웃/스트레스', '미래 방향성',
];

export default function PremiumInfoScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const colors = useColors();
  const [profileAge, setProfileAge] = useState('');
  const [profileJob, setProfileJob] = useState('');
  const [profileFaith, setProfileFaith] = useState('');
  const [profileConcerns, setProfileConcerns] = useState<string[]>([]);
  const [accessError, setAccessError] = useState<string | null>(null);
  const [hasStartGrant, setHasStartGrant] = useState(false);
  const [grantChecked, setGrantChecked] = useState(false);
  const consumeEntitlement = trpc.commerce.entitlement.consumeForAnalysisStart.useMutation();
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    const loadProfile = async () => {
      const saved = await AsyncStorage.getItem('userProfile');
      if (!saved) return;
      const profile = JSON.parse(saved);
      if (profile.age) setProfileAge(profile.age);
      if (profile.job) setProfileJob(profile.job);
      if (profile.faith) setProfileFaith(profile.faith);
      if (profile.concerns) setProfileConcerns(profile.concerns);
    };
    loadProfile();
  }, []);

  useEffect(() => {
    getCommerceStartGrant('personal_deep')
      .then(async (grant) => {
        setHasStartGrant(Boolean(grant));
        if (grant) return;
        // A consumed grant is absent during an existing run. A local started flag alone never grants a new run.
        const delivery = await getCommerceAnalysisDelivery('personal_deep');
        const started = await hasCommerceAnalysisStarted('personal_deep');
        if (started && delivery && delivery.productCode === 'personal_deep' && Number.isInteger(delivery.analysisRunId) && delivery.analysisRunId > 0 && delivery.accessToken && new Date(delivery.expiresAt).getTime() > Date.now()) {
          const cards = JSON.parse(await AsyncStorage.getItem('premiumSelectedCards') ?? '[]');
          const selectedColors = JSON.parse(await AsyncStorage.getItem('premiumSelectedColors') ?? '[]');
          router.replace(Array.isArray(cards) && cards.length === 3 ? '/premium-result' as any : Array.isArray(selectedColors) && selectedColors.length === 3 ? '/premium-select' as any : '/premium-color-select' as any);
          return;
        }
        router.replace('/(tabs)/commerce-checkout?product=personal_deep' as any);
      })
      .catch(() => setAccessError('구매권한을 확인하지 못했습니다. 이미 결제했다면 다시 결제하지 말고 잠시 후 다시 열어 주세요.'))
      .finally(() => setGrantChecked(true));
  }, []);

  const toggleConcern = (item: string) => {
    setProfileConcerns((previous) => {
      if (previous.includes(item)) return previous.filter((concern) => concern !== item);
      if (previous.length >= 2) return previous;
      return [...previous, item];
    });
  };

  const canContinue = Boolean(profileAge && profileJob && profileFaith) && grantChecked && hasStartGrant && !starting;

  const handleContinue = async () => {
    if (!canContinue) return;
    setAccessError(null);
    setStarting(true);
    if (Platform.OS !== 'web') {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    }

    try {
      const grant = await getCommerceStartGrant('personal_deep');
      // Provider flags never bypass purchase. Existing grants remain usable even while payment is disconnected.
      if (!grant) {
        setHasStartGrant(false);
        setAccessError('유효한 이용권을 찾지 못했습니다. 이미 결제했다면 마이페이지에서 기존 이용권을 확인해 주세요.');
        return;
      }
      await AsyncStorage.setItem('userProfile', JSON.stringify({
        age: profileAge,
        job: profileJob,
        faith: profileFaith,
        concerns: profileConcerns,
      }));
      const consumed = await consumeEntitlement.mutateAsync({ accessToken: grant.accessToken, productCode: 'personal_deep' });
      await removeCommerceStartGrant('personal_deep');
      setHasStartGrant(false);
      await markCommerceAnalysisStarted('personal_deep');
      await saveCommerceAnalysisDelivery(consumed.deliveryGrant);
      if (await getTrialStatus() === 'none') {
        await startTrial();
      }
    } catch {
      setAccessError('구매권한을 확인하지 못했습니다. 결제를 다시 진행하지 말고 잠시 후 다시 시도해 주세요.');
      return;
    } finally {
      setStarting(false);
    }
    router.push('/premium-color-select' as any);
  };

  if (!grantChecked || !hasStartGrant) {
    return (
      <ScreenContainer edges={['top', 'left', 'right']}>
        <View style={styles.accessGate} testID="personal-profile-payment-gate">
          {!grantChecked ? <ActivityIndicator /> : null}
          <Text style={[styles.title, { color: colors.foreground }]}>{!grantChecked ? '결제 이용권 확인 중' : '결제금액을 먼저 확인해 주세요'}</Text>
          <Text style={[styles.subtitle, { color: colors.muted }]}>나이·프로필 입력은 결제 승인 확인 후에 진행합니다. 기존 이용권과 완료된 결과는 그대로 유지됩니다.</Text>
          {accessError ? <Text style={styles.accessError}>{accessError}</Text> : null}
          {grantChecked ? <>
            <Pressable testID="personal-profile-open-checkout" onPress={() => router.replace('/(tabs)/commerce-checkout?product=personal_deep' as any)} style={[styles.continueButton, { backgroundColor: '#8BAF8B' }]}><Text style={styles.continueButtonText}>결제금액 확인하기</Text></Pressable>
            <Pressable onPress={() => router.push('/my-page' as any)}><Text style={[styles.subtitle, { color: colors.primary }]}>이미 결제한 이용권·결과 확인</Text></Pressable>
          </> : null}
        </View>
      </ScreenContainer>
    );
  }

  return (
    <ScreenContainer edges={['top', 'left', 'right']}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.flex}>
        <ScrollView contentContainerStyle={[styles.scroll, { paddingBottom: Math.max(insets.bottom, 24) + 48 }]} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          <View style={styles.header}>
            <Pressable
              style={({ pressed }) => [styles.backButton, { backgroundColor: colors.surface }, pressed && { opacity: 0.7 }]}
              onPress={() => router.back()}
            >
              <Text style={[styles.backButtonText, { color: colors.muted }]}>←</Text>
            </Pressable>
            <Text style={[styles.title, { color: colors.foreground }]}>개인 심화분석 정보 입력</Text>
            <Text style={[styles.subtitle, { color: colors.muted }]}>더 정확한 맞춤 해석을 위해{`\n`}간단한 정보를 입력해 주세요.</Text>
          </View>

          <View style={styles.section}>
            <Text style={[styles.label, { color: colors.foreground }]}>나이</Text>
            <TextInput
              style={[styles.ageInput, { backgroundColor: colors.surface, borderColor: profileAge ? '#8BAF8B' : colors.border, color: colors.foreground }]}
              placeholder="나이를 입력하세요 (예: 35)"
              placeholderTextColor={colors.muted}
              keyboardType="numeric"
              value={profileAge}
              onChangeText={(text) => setProfileAge(text.replace(/[^0-9]/g, ''))}
              maxLength={3}
              returnKeyType="done"
            />
          </View>

          <View style={styles.section}>
            <Text style={[styles.label, { color: colors.foreground }]}>직업</Text>
            <View style={styles.chipGrid}>
              {JOB_OPTIONS.map((job) => (
                <TouchableOpacity
                  key={job}
                  style={[styles.chip, { backgroundColor: profileJob === job ? '#8BAF8B' : colors.surface, borderColor: profileJob === job ? '#8BAF8B' : colors.border }]}
                  onPress={() => setProfileJob(job)}
                  activeOpacity={0.7}
                >
                  <Text style={[styles.chipText, { color: profileJob === job ? '#FFFFFF' : colors.foreground, fontWeight: profileJob === job ? '700' : '400' }]}>{job}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>

          <View style={styles.section}>
            <Text style={[styles.label, { color: colors.foreground }]}>신앙 여부</Text>
            <View style={styles.faithRow}>
              {FAITH_OPTIONS.map((faith) => (
                <TouchableOpacity
                  key={faith}
                  style={[styles.faithChip, { backgroundColor: profileFaith === faith ? '#8BAF8B' : colors.surface, borderColor: profileFaith === faith ? '#8BAF8B' : colors.border }]}
                  onPress={() => setProfileFaith(faith)}
                  activeOpacity={0.7}
                >
                  <Text style={[styles.chipText, { color: profileFaith === faith ? '#FFFFFF' : colors.foreground, fontWeight: profileFaith === faith ? '700' : '400' }]}>{faith}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>

          <View style={styles.section}>
            <Text style={[styles.label, { color: colors.foreground }]}>현재 가장 고민되는 분야 <Text style={[styles.labelHint, { color: colors.muted }]}>(최대 2개)</Text></Text>
            <View style={styles.chipGrid}>
              {CONCERN_OPTIONS.map((item) => {
                const selected = profileConcerns.includes(item);
                const disabled = !selected && profileConcerns.length >= 2;
                return (
                  <TouchableOpacity
                    key={item}
                    style={[styles.chip, { backgroundColor: selected ? '#7B9FBF' : colors.surface, borderColor: selected ? '#7B9FBF' : colors.border, opacity: disabled ? 0.45 : 1 }]}
                    onPress={() => !disabled && toggleConcern(item)}
                    activeOpacity={disabled ? 1 : 0.7}
                  >
                    <Text style={[styles.chipText, { color: selected ? '#FFFFFF' : colors.foreground, fontWeight: selected ? '700' : '400' }]}>{item}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>

          <Pressable
            style={({ pressed }) => [styles.continueButton, { backgroundColor: canContinue ? '#8BAF8B' : colors.border }, pressed && canContinue && { opacity: 0.85, transform: [{ scale: 0.97 }] }]}
            onPress={handleContinue}
            disabled={!canContinue}
          >
            <Text style={styles.continueButtonText}>{starting ? '이용권 확인 중…' : '컬러 선택하기 →'}</Text>
          </Pressable>
          {accessError ? <Text style={styles.accessError}>{accessError}</Text> : null}
          <Text style={[styles.privacyNote, { color: colors.muted }]}>입력하신 정보는 결과 해석에만 활용되며{`\n`}외부로 전송되지 않습니다.</Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  accessGate: { flex: 1, justifyContent: 'center', padding: 24, gap: 16 },
  scroll: { paddingHorizontal: 24, paddingTop: 20, paddingBottom: 48 },
  header: { alignItems: 'center', marginBottom: 30 },
  backButton: { position: 'absolute', left: 0, top: 0, width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  backButtonText: { fontSize: 18, fontWeight: '700' },
  title: { fontSize: 22, fontWeight: '800', marginTop: 6, marginBottom: 8, letterSpacing: -0.3, textAlign: 'center' },
  subtitle: { fontSize: 14, lineHeight: 22, textAlign: 'center' },
  section: { marginBottom: 24 },
  label: { fontSize: 15, fontWeight: '700', marginBottom: 12 },
  labelHint: { fontSize: 13, fontWeight: '400' },
  ageInput: { borderWidth: 1.5, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 14, fontSize: 16 },
  chipGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  chip: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 24, borderWidth: 1.5 },
  chipText: { fontSize: 14 },
  faithRow: { flexDirection: 'row', gap: 12 },
  faithChip: { flex: 1, paddingVertical: 14, borderRadius: 12, borderWidth: 1.5, alignItems: 'center' },
  continueButton: { borderRadius: 16, paddingVertical: 18, alignItems: 'center', marginTop: 8, marginBottom: 16 },
  continueButtonText: { color: '#FFFFFF', fontSize: 17, fontWeight: '700', letterSpacing: 0.3 },
  accessError: { color: '#9D3A34', fontSize: 13, textAlign: 'center', lineHeight: 20, marginBottom: 12 },
  privacyNote: { fontSize: 12, textAlign: 'center', lineHeight: 20 },
});
