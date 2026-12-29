import { ref } from 'vue';
import { parseCheckinsCsv } from '../core/portfolio-stats.js';
import { downloadCsv } from '../core/csv-export.js';

export function useCheckinCsv({
  endpoint, request, dateFormat, pending, feedbackArea, status, error,
  filteredExecutions, hasMoreExecutions, checkinFilter, executions,
  executionSummary, executionCashflows, refreshQuotesForPricedHoldings,
}) {
  const exportingCsv = ref(false);
  const showCsvImport = ref(false);
  const csvImportText = ref('');
  const importingCsv = ref(false);

  async function handleCsvFile(event) {
    const file = event.target?.files?.[0];
    if (!file) return;
    try {
      csvImportText.value = await file.text();
    } catch {
      feedbackArea.value = 'checkins';
      error.value = '读取 CSV 文件失败。';
    }
    event.target.value = '';
  }

  async function submitCsvImport() {
    if (importingCsv.value || pending.value) return;
    feedbackArea.value = 'checkins';
    error.value = '';
    status.value = '';
    let rows;
    try {
      rows = parseCheckinsCsv(csvImportText.value);
    } catch {
      error.value = '未解析到有效记录，请检查 CSV 格式。';
      return;
    }
    if (!rows.length) {
      error.value = '未解析到有效记录，请按「日期,标的,金额,单价(可选),方向(买入/卖出),备注」格式填写。';
      return;
    }
    importingCsv.value = true;
    try {
      const response = await fetch(`${endpoint}/checkins/import`, {
        method: 'POST',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rows }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        error.value = data?.errors?.[0] || data?.error || '批量导入失败，请检查 CSV 格式。';
        return;
      }
      if (Array.isArray(data.executions)) executions.value = data.executions;
      if (Array.isArray(data.executionSummary)) executionSummary.value = data.executionSummary;
      if (Array.isArray(data.executionCashflows)) executionCashflows.value = data.executionCashflows;
      csvImportText.value = '';
      showCsvImport.value = false;
      refreshQuotesForPricedHoldings();
      const skipNote = data.skipped ? `，跳过 ${data.skipped} 条（${data.errors?.[0] || '格式或计划不匹配'}）` : '';
      status.value = `成功导入 ${data.imported} 条打卡记录${skipNote}。`;
    } catch {
      error.value = '批量导入失败，请稍后重试。';
    } finally {
      importingCsv.value = false;
    }
  }

  async function exportCheckinsCsv() {
    if (exportingCsv.value) return;
    exportingCsv.value = true;
    feedbackArea.value = 'checkins';
    error.value = '';
    try {
      let rows = filteredExecutions.value;
      if (hasMoreExecutions.value) {
        try {
          const query = checkinFilter.value !== 'all' ? `&planId=${encodeURIComponent(checkinFilter.value)}` : '';
          const data = await request(`${endpoint}/checkins?limit=1000${query}`);
          if (Array.isArray(data?.executions)) rows = data.executions;
        } catch {
          // Fallback to already-loaded records.
        }
      }
      const header = ['打卡时间', '标的', '实投金额', '币种', '方向', '计价日期', '成交单价', '折算份额', '备注'];
      const lines = [
        header,
        ...rows.map(row => [
          dateFormat.format(row.executedAt),
          row.symbol,
          row.amount,
          row.currency,
          row.side === 'sell' ? '卖出' : '买入',
          row.navDate ?? '',
          row.unitPrice ?? '',
          row.shares ?? '',
          row.note ?? '',
        ]),
      ];
      downloadCsv(`plans-checkins-${new Date().toISOString().slice(0, 10)}.csv`, lines);
      status.value = `已导出 ${rows.length} 条打卡记录。`;
    } catch {
      error.value = '导出 CSV 失败，请稍后重试。';
    } finally {
      exportingCsv.value = false;
    }
  }

  return {
    showCsvImport, csvImportText, importingCsv, exportingCsv,
    handleCsvFile, submitCsvImport, exportCheckinsCsv,
  };
}
