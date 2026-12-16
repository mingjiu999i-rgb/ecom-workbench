import { FileSpreadsheet } from 'lucide-react'
import type { WorkbenchData } from '../types/models'
import { exportClientBriefWorkbook } from '../utils/clientBriefWorkbook'
import type { SettlementExportOptions } from '../utils/settlementWorkbook'

type ClientBriefExportButtonProps = {
  data: WorkbenchData
  options: SettlementExportOptions
  disabled: boolean
  onError: (message: string) => void
}

// Display-only export trigger for the client-facing brief workbook.
// Never mutates workbench state or alters existing settlement export behavior.
export function ClientBriefExportButton({ data, options, disabled, onError }: ClientBriefExportButtonProps) {
  const handleExport = () => {
    onError('')
    try {
      exportClientBriefWorkbook(data, options)
    } catch (cause) {
      onError(cause instanceof Error ? cause.message : '甲方简版日报导出失败')
    }
  }

  return (
    <button
      type="button"
      className="button secondary"
      disabled={disabled}
      title="导出发给甲方的清爽版经营日报（经营简报 / 退款追踪 / 周月趋势 / 每日明细）"
      onClick={handleExport}
    >
      <FileSpreadsheet size={16} />
      导出甲方简版日报
    </button>
  )
}
