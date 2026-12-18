/**
 * Screen: CP-12 / CP-13 — Customer Transaction History Screen
 * Traceability: PondFish Customer Mobile App UI Specification (Sections 71, 72, 73, 74), Master PRD v2 (Section 18)
 * 
 * Lists completed customer physical purchases and counter settlements with item details,
 * subscription credit applied, and receipt views.
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  FlatList,
  Modal,
  ScrollView,
  StatusBar,
  RefreshControl,
  ActivityIndicator,
} from 'react-native';
import { colors } from '../theme/colors';
import { api } from '../services/api';

export default function TransactionHistoryScreen({ routeParams = {}, onNavigate, onGoBack }) {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [transactions, setTransactions] = useState([]);
  const [errorMessage, setErrorMessage] = useState(null);
  const [selectedTx, setSelectedTx] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const isMountedRef = useRef(true);
  const requestSeqRef = useRef(0);
  const detailSeqRef = useRef(0);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const fetchTransactions = useCallback(async () => {
    const currentSeq = ++requestSeqRef.current;
    try {
      if (isMountedRef.current && currentSeq === requestSeqRef.current) {
        setErrorMessage(null);
      }
      const res = await api.getCustomerTransactions({ limit: 50 });

      if (!isMountedRef.current || currentSeq !== requestSeqRef.current) {
        return;
      }
      if (res?.success && Array.isArray(res.data)) {
        setTransactions(res.data);
      } else if (res && res.success === false) {
        setErrorMessage(res.error?.message || res.message || 'Unable to load transaction history.');
      }
    } catch (err) {
      if (!isMountedRef.current || currentSeq !== requestSeqRef.current) {
        return;
      }
      console.warn('[TRANSACTION HISTORY ERROR]', err);
      setErrorMessage(err.message || 'Unable to load transaction history.');
    } finally {
      if (isMountedRef.current && currentSeq === requestSeqRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    fetchTransactions();
  }, [fetchTransactions]);

  const handleRefresh = useCallback(() => {
    setRefreshing(true);
    fetchTransactions();
  }, [fetchTransactions]);

  const handleOpenReceipt = useCallback(async (tx) => {
    if (!tx) return;
    setSelectedTx(tx);
    if (!tx.id || typeof api.getTransactionDetails !== 'function') return;

    const seq = ++detailSeqRef.current;
    setLoadingDetail(true);
    try {
      const res = await api.getTransactionDetails(tx.id);
      if (!isMountedRef.current || seq !== detailSeqRef.current) return;
      if (res?.success && res?.data) {
        setSelectedTx(res.data);
      }
    } catch (_err) {
      // Keep summary card data visible in modal if detail fetch fails
    } finally {
      if (isMountedRef.current && seq === detailSeqRef.current) {
        setLoadingDetail(false);
      }
    }
  }, []);

  const renderTransactionCard = useCallback(({ item: tx }) => {
    const items = Array.isArray(tx.items) ? tx.items : [];
    const isSubOnly = tx.paymentMethod === 'SUBSCRIPTION_ONLY';
    const status = tx.status || 'COMPLETED';
    const statusColor =
      status === 'COMPLETED'
        ? colors.freshGreen
        : status === 'PENDING'
        ? colors.warning
        : status === 'FAILED'
        ? colors.freshRed
        : colors.textMuted;

    const paymentMethodLabel =
      tx.paymentMethod === 'SUBSCRIPTION_ONLY'
        ? 'Subscription'
        : tx.paymentMethod === 'RAZORPAY'
        ? 'Razorpay'
        : tx.paymentMethod === 'CASH'
        ? 'Cash'
        : tx.paymentMethod === 'UPI'
        ? 'UPI'
        : tx.paymentMethod || 'Counter';

    let dateStr = '';
    if (tx.createdAt) {
      const parsedDate = new Date(tx.createdAt);
      if (!isNaN(parsedDate.getTime())) {
        dateStr = parsedDate.toLocaleDateString('en-IN', {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        });
      }
    }

    return (
      <TouchableOpacity
        style={styles.card}
        onPress={() => handleOpenReceipt(tx)}
        activeOpacity={0.8}
        accessibilityRole="button"
        accessibilityLabel={`View receipt ${tx.transactionNumber || ''}`}
      >
        {/* Card Top Row */}
        <View style={styles.cardTopRow}>
          <View style={{ flex: 1 }}>
            <Text style={styles.txNumber}>{tx.transactionNumber}</Text>
            <Text style={styles.txDate}>{dateStr}</Text>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            {/* Status Pill */}
            <View
              style={[
                styles.statusPill,
                { backgroundColor: `${statusColor}22`, borderColor: `${statusColor}55` },
              ]}
            >
              <Text style={[styles.statusPillText, { color: statusColor }]}>
                {status}
              </Text>
            </View>

            {/* Method Pill */}
            <View
              style={[
                styles.methodPill,
                isSubOnly ? styles.methodPillSub : styles.methodPillRazorpay,
              ]}
            >
              <Text
                style={[
                  styles.methodPillText,
                  isSubOnly ? styles.methodTextSub : styles.methodTextRazorpay,
                ]}
              >
                {paymentMethodLabel}
              </Text>
            </View>
          </View>
        </View>

        {/* Bill ID Tag */}
        {Boolean(tx.billNumber) && (
          <View style={styles.billTagRow}>
            <Text style={styles.billTagLabel}>Bill ID:</Text>
            <Text style={styles.billTagValue}>{tx.billNumber}</Text>
          </View>
        )}

        <View style={styles.divider} />

        {/* Items Summary */}
        <View style={styles.itemsBox}>
          {items.length > 0 ? (
            items.map((it, idx) => (
              <View key={it.id || idx} style={styles.itemRow}>
                <Text style={styles.itemName}>
                  • {it.fishName} ({it.quantityKg} kg)
                </Text>
                <Text style={styles.itemSubtotal}>₹{Number(it.subtotal || 0).toFixed(2)}</Text>
              </View>
            ))
          ) : (
            <Text style={{ fontSize: 12, color: colors.textMuted, fontStyle: 'italic' }}>
              In-store counter purchase settlement
            </Text>
          )}
        </View>

        <View style={styles.divider} />

        {/* Financial Summary */}
        <View style={styles.financeRow}>
          <View>
            {Number(tx.subCreditUsed || 0) > 0 && (
              <Text style={styles.creditText}>
                Credit Applied: -₹{Number(tx.subCreditUsed || 0).toFixed(2)}
              </Text>
            )}
            <Text style={styles.totalLabel}>
              Total Bill: ₹{Number(tx.totalBillAmount || 0).toFixed(2)}
            </Text>
            {Number(tx.razorpayGatewayFee || 0) > 0 && (
              <Text style={{ fontSize: 11, color: colors.textMuted }}>
                Gateway Fee: ₹{Number(tx.razorpayGatewayFee || 0).toFixed(2)}
              </Text>
            )}
          </View>

          <View style={{ alignItems: 'flex-end' }}>
            <Text style={styles.paidLabel}>Paid Amount</Text>
            <Text style={styles.paidAmount}>₹{Number(tx.finalPaidAmount || 0).toFixed(2)}</Text>
          </View>
        </View>
      </TouchableOpacity>
    );
  }, [handleOpenReceipt]);

  return (
    <View style={styles.container}>
      <StatusBar barStyle="dark-content" backgroundColor={colors.bgMain} />

      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backButton}
          onPress={() => {
            if (onGoBack) {
              onGoBack('HOME');
              return;
            }
            const target =
              routeParams?.returnTo && routeParams.returnTo !== 'TRANSACTION_HISTORY'
                ? routeParams.returnTo
                : 'HOME';
            if (onNavigate) onNavigate(target);
          }}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityLabel="Go back"
        >
          <Text style={styles.backButtonText}>←</Text>
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>Transaction History</Text>
          <Text style={styles.headerSub}>Completed in-store purchases & settlements</Text>
        </View>
        <TouchableOpacity
          style={styles.scanActionBtn}
          onPress={() => onNavigate('SCAN_BILL', { returnTo: 'TRANSACTION_HISTORY' })}
          activeOpacity={0.8}
        >
          <Text style={styles.scanActionText}>+ Scan Bill</Text>
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={colors.accent} />
          <Text style={styles.loadingText}>Loading transactions...</Text>
        </View>
      ) : errorMessage ? (
        <View style={styles.errorContainer}>
          <Text style={styles.errorIcon}>⚠️</Text>
          <Text style={styles.errorTitle}>Unable to Load History</Text>
          <Text style={styles.errorDesc}>{errorMessage}</Text>
          <TouchableOpacity style={styles.retryBtn} onPress={fetchTransactions}>
            <Text style={styles.retryBtnText}>Try Again</Text>
          </TouchableOpacity>
        </View>
      ) : transactions.length === 0 ? (
        <View style={styles.emptyContainer}>
          <Text style={styles.emptyIcon}>🧾</Text>
          <Text style={styles.emptyTitle}>No Transactions Yet</Text>
          <Text style={styles.emptyDesc}>
            Your completed physical store purchases and counter settlements will appear here.
          </Text>
          <TouchableOpacity
            style={styles.emptyScanBtn}
            onPress={() => onNavigate('SCAN_BILL', { returnTo: 'TRANSACTION_HISTORY' })}
            activeOpacity={0.8}
          >
            <Text style={styles.emptyScanBtnText}>Scan Counter Bill</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.emptyScanBtn, { backgroundColor: colors.bgSurface, marginTop: 10 }]}
            onPress={() => onNavigate('HOME')}
            activeOpacity={0.8}
          >
            <Text style={[styles.emptyScanBtnText, { color: colors.textPrimary }]}>Browse Today’s Fresh Catch</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          data={transactions}
          keyExtractor={(item) => String(item.id || item.transactionNumber)}
          renderItem={renderTransactionCard}
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}
          initialNumToRender={8}
          maxToRenderPerBatch={8}
          windowSize={5}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={handleRefresh}
              tintColor={colors.accent}
              colors={[colors.primary]}
            />
          }
        />
      )}

      {/* Transaction Receipt Detail Modal */}
      <Modal
        visible={Boolean(selectedTx)}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setSelectedTx(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Receipt Details</Text>
              <TouchableOpacity
                style={styles.modalCloseBtn}
                onPress={() => setSelectedTx(null)}
                accessibilityRole="button"
                accessibilityLabel="Close receipt details"
              >
                <Text style={styles.modalCloseText}>✕</Text>
              </TouchableOpacity>
            </View>

            {selectedTx && (
              <ScrollView style={{ maxHeight: 420 }} showsVerticalScrollIndicator={false}>
                <Text style={styles.modalTxNum}>{selectedTx.transactionNumber}</Text>
                {Boolean(selectedTx.billNumber) && (
                  <Text style={styles.modalSubMeta}>Bill: {selectedTx.billNumber}</Text>
                )}
                {loadingDetail && (
                  <ActivityIndicator size="small" color={colors.accent} style={{ marginVertical: 8 }} />
                )}

                <View style={styles.divider} />
                {(Array.isArray(selectedTx.items) ? selectedTx.items : []).map((it, idx) => (
                  <View key={it.id || idx} style={styles.itemRow}>
                    <Text style={styles.itemName}>
                      {it.fishName} ({it.quantityKg} kg)
                    </Text>
                    <Text style={styles.itemSubtotal}>₹{Number(it.subtotal || 0).toFixed(2)}</Text>
                  </View>
                ))}

                <View style={styles.divider} />
                <View style={styles.itemRow}>
                  <Text style={styles.totalLabel}>Total Bill</Text>
                  <Text style={styles.itemSubtotal}>₹{Number(selectedTx.totalBillAmount || 0).toFixed(2)}</Text>
                </View>
                {Number(selectedTx.subCreditUsed || 0) > 0 && (
                  <View style={styles.itemRow}>
                    <Text style={styles.creditText}>Subscription Credit</Text>
                    <Text style={styles.creditText}>-₹{Number(selectedTx.subCreditUsed || 0).toFixed(2)}</Text>
                  </View>
                )}
                {Number(selectedTx.razorpayGatewayFee || 0) > 0 && (
                  <View style={styles.itemRow}>
                    <Text style={styles.totalLabel}>Gateway Fee</Text>
                    <Text style={styles.itemSubtotal}>₹{Number(selectedTx.razorpayGatewayFee || 0).toFixed(2)}</Text>
                  </View>
                )}
                {Number(selectedTx.gstOnFee || 0) > 0 && (
                  <View style={styles.itemRow}>
                    <Text style={styles.totalLabel}>GST on Fee</Text>
                    <Text style={styles.itemSubtotal}>₹{Number(selectedTx.gstOnFee || 0).toFixed(2)}</Text>
                  </View>
                )}
                <View style={[styles.itemRow, { marginTop: 6 }]}>
                  <Text style={styles.headerTitle}>Paid Amount</Text>
                  <Text style={styles.paidAmount}>₹{Number(selectedTx.finalPaidAmount || 0).toFixed(2)}</Text>
                </View>
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bgMain,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 16,
    backgroundColor: colors.bgCard,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  backButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.bgMain,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  backButtonText: {
    color: colors.textPrimary,
    fontSize: 20,
    fontWeight: '700',
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  headerSub: {
    fontSize: 12,
    color: colors.textMuted,
    marginTop: 2,
  },
  scanActionBtn: {
    backgroundColor: colors.accent,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  scanActionText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  loadingText: {
    color: colors.textMuted,
    fontSize: 14,
    marginTop: 12,
  },
  errorContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  errorIcon: {
    fontSize: 40,
    marginBottom: 12,
  },
  errorTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  errorDesc: {
    fontSize: 13,
    color: colors.textMuted,
    textAlign: 'center',
    marginTop: 6,
    marginBottom: 16,
  },
  retryBtn: {
    backgroundColor: colors.accent,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 10,
  },
  retryBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  emptyContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
  },
  emptyIcon: {
    fontSize: 48,
    marginBottom: 16,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  emptyDesc: {
    fontSize: 13,
    color: colors.textMuted,
    textAlign: 'center',
    marginTop: 8,
    lineHeight: 20,
    marginBottom: 20,
  },
  emptyScanBtn: {
    backgroundColor: colors.accent,
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 12,
  },
  emptyScanBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  content: {
    padding: 16,
    paddingBottom: 40,
  },
  card: {
    backgroundColor: colors.bgCard,
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: 14,
  },
  cardTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  txNumber: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  txDate: {
    fontSize: 12,
    color: colors.textMuted,
    marginTop: 2,
  },
  statusPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
  },
  statusPillText: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  methodPill: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  methodPillSub: {
    backgroundColor: 'rgba(22, 163, 74, 0.15)',
  },
  methodPillRazorpay: {
    backgroundColor: 'rgba(2, 132, 199, 0.15)',
  },
  methodPillText: {
    fontSize: 11,
    fontWeight: '800',
  },
  methodTextSub: {
    color: colors.freshGreen,
  },
  methodTextRazorpay: {
    color: colors.accent,
  },
  billTagRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 6,
  },
  billTagLabel: {
    fontSize: 12,
    color: colors.textMuted,
    marginRight: 4,
  },
  billTagValue: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  divider: {
    height: 1,
    backgroundColor: colors.border,
    marginVertical: 10,
  },
  itemsBox: {
    paddingVertical: 2,
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 3,
  },
  itemName: {
    flex: 1,
    paddingRight: 8,
    fontSize: 13,
    color: colors.textPrimary,
  },
  itemSubtotal: {
    flexShrink: 0,
    fontSize: 13,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  financeRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
  },
  creditText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.freshGreen,
    marginBottom: 2,
  },
  totalLabel: {
    fontSize: 12,
    color: colors.textMuted,
  },
  paidLabel: {
    fontSize: 11,
    color: colors.textMuted,
  },
  paidAmount: {
    fontSize: 18,
    fontWeight: '900',
    color: colors.freshGreen,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(13, 32, 59, 0.45)',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    backgroundColor: colors.bgCard,
    borderRadius: 16,
    padding: 20,
    borderWidth: 1,
    borderColor: colors.border,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  modalCloseBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.bgSurface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalCloseText: {
    fontSize: 16,
    color: colors.textSecondary,
    fontWeight: '700',
  },
  modalTxNum: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  modalSubMeta: {
    fontSize: 12,
    color: colors.textMuted,
    marginTop: 2,
  },
});
