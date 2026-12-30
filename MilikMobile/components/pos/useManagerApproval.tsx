// Manager PIN approval as a promise (web components/pos/useManagerApproval.jsx + ManagerApprovalModal.jsx).
//   const { requestApproval, approvalSheet } = useManagerApproval();
//   const token = await requestApproval('override', 'Price change on this sale');   // null = cancelled
// action: 'override' | 'void' | 'refund' | 'cashout'. The token is single-use and lasts 10 minutes.
import { useCallback, useRef, useState } from 'react';
import { Text, StyleSheet } from 'react-native';
import PosSheet from './PosSheet';
import PinPad from './PinPad';
import { theme } from '../../constants/theme';
import { posApi } from '../../services/posApi';
import { APPROVAL_LABELS } from '../../utils/pos';

/** pinLength: the company's PIN length (POS settings), so the pad approves on the last digit. */
export function useManagerApproval(pinLength?: number) {
  const [request, setRequest] = useState<{ action: string; reason: string } | null>(null);
  const resolver = useRef<((token: string | null) => void) | null>(null);

  const finish = useCallback((value: string | null) => {
    const resolve = resolver.current;
    resolver.current = null;
    setRequest(null);
    resolve?.(value);
  }, []);

  const requestApproval = useCallback((action: string, reason = '') => {
    resolver.current?.(null); // a second request replaces the first
    return new Promise<string | null>((resolve) => {
      resolver.current = resolve;
      setRequest({ action, reason });
    });
  }, []);

  const action = request?.action ?? '';
  const verify = useCallback(async (pin: string) => {
    const result = await posApi.verifyPin({ pin, purpose: 'approve', action });
    finish(result.token);
  }, [action, finish]);
  const cancel = useCallback(() => finish(null), [finish]);

  const approvalSheet = (
    <PosSheet visible={!!request} title={`Manager approval — ${APPROVAL_LABELS[action] || 'Approval'}`} onClose={cancel}>
      <Text style={s.msg}>
        {request?.reason ? <Text style={s.reason}>{request.reason}{'\n'}</Text> : null}
        A manager types their PIN to allow this once.
      </Text>
      <PinPad onSubmit={verify} onCancel={cancel} length={pinLength} />
    </PosSheet>
  );

  return { requestApproval, approvalSheet };
}

const s = StyleSheet.create({
  msg:    { textAlign: 'center', fontSize: 13, lineHeight: 19, color: theme.color.textSecondary },
  reason: { fontWeight: '800', color: theme.color.text },
});
