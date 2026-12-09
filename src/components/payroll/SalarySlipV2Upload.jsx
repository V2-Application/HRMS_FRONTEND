import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Card,
  Button,
  Upload,
  Typography,
  DatePicker,
  Table,
  Alert,
  Space,
  Row,
  Col,
  Input,
  Tag,
  Empty,
  Tooltip,
  Descriptions,
  Collapse,
  Badge,
  Modal,
  Popconfirm,
  Result,
  message,
} from 'antd'
import { useSelector } from 'react-redux'
import { hasRbacPage } from '../../utils/hasRbacPage'
import {
  CloudUploadOutlined,
  DownloadOutlined,
  FileExcelOutlined,
  ReloadOutlined,
  SearchOutlined,
  TeamOutlined,
  WalletOutlined,
  MinusCircleOutlined,
  BankOutlined,
  EnvironmentOutlined,
  SafetyCertificateOutlined,
  CheckCircleFilled,
  InfoCircleOutlined,
  DeleteOutlined,
  ExclamationCircleFilled,
} from '@ant-design/icons'
import dayjs from 'dayjs'
import { saveAs } from 'file-saver'
import {
  uploadSalarySlipV2,
  getSalarySlipV2Months,
  downloadSalarySlipV2Template,
  getSalarySlipV2MonthData,
  exportSalarySlipV2Month,
  deleteSalarySlipV2,
} from '../../services/Services'

const { Text, Title } = Typography
const { Dragger } = Upload

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
// dayjs -> 'Sep-26' (the key the slip page sends); no locale/format plugin needed
const toMonthKey = (d) => `${MONTHS[d.month()]}-${String(d.year()).slice(-2)}`

const inr = (v, digits = 0) =>
  `₹ ${Number(v || 0).toLocaleString('en-IN', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`
const amt = (v) =>
  v === null || v === undefined
    ? '-'
    : Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const fmtDateTime = (v) => (v ? dayjs(v).format('DD-MMM-YYYY hh:mm A') : '-')
const fmtDate = (v) => (v ? dayjs(v).format('DD-MMM-YYYY') : '-')

// ---------- small presentational pieces ----------
const StatCard = ({ icon, label, value, color, sub }) => (
  <Card
    size="small"
    bordered={false}
    style={{
      borderRadius: 12,
      boxShadow: '0 1px 3px rgba(15, 23, 42, 0.08)',
      borderTop: `3px solid ${color}`,
      height: '100%',
    }}
    bodyStyle={{ padding: '14px 16px' }}
  >
    <Space align="start" size={12}>
      <div
        style={{
          width: 40,
          height: 40,
          borderRadius: 10,
          background: `${color}1A`,
          color,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: 20,
          flexShrink: 0,
        }}
      >
        {icon}
      </div>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: 12, color: '#64748B', fontWeight: 500 }}>{label}</div>
        <div style={{ fontSize: 20, fontWeight: 700, color: '#0F172A', lineHeight: 1.3 }}>
          {value}
        </div>
        {sub && <div style={{ fontSize: 12, color: '#94A3B8' }}>{sub}</div>}
      </div>
    </Space>
  </Card>
)

const DetailBlock = ({ title, items }) => (
  <Descriptions
    size="small"
    column={1}
    bordered
    title={<span style={{ fontSize: 13 }}>{title}</span>}
    labelStyle={{ width: 170, background: '#F8FAFC' }}
    contentStyle={{ textAlign: 'right' }}
  >
    {items.map(([label, value]) => (
      <Descriptions.Item key={label} label={label}>
        {value}
      </Descriptions.Item>
    ))}
  </Descriptions>
)

/**
 * Salary Slips V2 Upload (/salary-slips-v2-upload).
 * Month-wise UPSERT into dbo.tblSalarySlipData (read by the Salary Slips V2 page):
 * existing employees of the month are updated, new ones inserted, nobody is deleted.
 * Below the uploader: summary + searchable table of any uploaded month.
 */
export default function SalarySlipV2Upload() {
  // Only roles ticked for this page in RBAC (no admin bypass; the API checks the same).
  const permissions = useSelector((state) => state?.auth?.permissions)
  const pageAllowed = hasRbacPage(permissions, 'Salary Slips V2 Upload')

  // upload
  const [uploadMonth, setUploadMonth] = useState(null)
  const [fileList, setFileList] = useState([])
  const [uploading, setUploading] = useState(false)
  const [result, setResult] = useState(null) // { ok, message, errors[], unknownHeaders[], counts }

  // history
  const [history, setHistory] = useState({ months: [], uploads: [] })
  const [historyLoading, setHistoryLoading] = useState(false)

  // month data
  const [viewMonth, setViewMonth] = useState(null)
  const [search, setSearch] = useState('')
  const [searchText, setSearchText] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [data, setData] = useState({ total: 0, totals: null, rows: [] })
  const [dataLoading, setDataLoading] = useState(false)
  const [exporting, setExporting] = useState(false)

  // delete
  const [selectedEcodes, setSelectedEcodes] = useState([])
  const [deleting, setDeleting] = useState(false)
  const [monthDeleteOpen, setMonthDeleteOpen] = useState(false)
  const [monthDeleteConfirm, setMonthDeleteConfirm] = useState('')

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true)
    try {
      const res = await getSalarySlipV2Months()
      const months = res?.months || []
      setHistory({ months, uploads: res?.uploads || [] })
      setViewMonth((cur) => cur || months[0]?.slipMonth || null)
    } catch (e) {
      message.error(e?.response?.data?.message || 'Could not load uploaded months')
    } finally {
      setHistoryLoading(false)
    }
  }, [])

  const loadMonth = useCallback(async () => {
    if (!viewMonth) return
    setDataLoading(true)
    try {
      const res = await getSalarySlipV2MonthData({ month: viewMonth, search, page, pageSize })
      setData({ total: res?.total || 0, totals: res?.totals || null, rows: res?.rows || [] })
    } catch (e) {
      message.error(e?.response?.data?.message || 'Could not load month data')
    } finally {
      setDataLoading(false)
    }
  }, [viewMonth, search, page, pageSize])

  useEffect(() => {
    if (pageAllowed) loadHistory()
  }, [loadHistory, pageAllowed])

  useEffect(() => {
    if (pageAllowed) loadMonth()
  }, [loadMonth, pageAllowed])

  // a selection only makes sense inside one month
  useEffect(() => {
    setSelectedEcodes([])
  }, [viewMonth])

  // ---------- delete ----------
  const afterDelete = async (res) => {
    message.success(res?.message || 'Deleted')
    setSelectedEcodes([])
    await loadHistory()
    loadMonth()
  }

  const handleDeleteSelected = async () => {
    if (!viewMonth || selectedEcodes.length === 0) return
    setDeleting(true)
    try {
      const res = await deleteSalarySlipV2({ month: viewMonth, ecodes: selectedEcodes })
      await afterDelete(res)
    } catch (e) {
      message.error(e?.response?.data?.message || 'Delete failed')
    } finally {
      setDeleting(false)
    }
  }

  const handleDeleteMonth = async () => {
    if (!viewMonth) return
    setDeleting(true)
    try {
      const res = await deleteSalarySlipV2({ month: viewMonth, allMonth: true, confirm: monthDeleteConfirm })
      setMonthDeleteOpen(false)
      setMonthDeleteConfirm('')
      // the month is gone: fall back to the newest remaining one
      setViewMonth(null)
      await afterDelete(res)
    } catch (e) {
      message.error(e?.response?.data?.message || 'Delete failed')
    } finally {
      setDeleting(false)
    }
  }

  // ---------- actions ----------
  const handleTemplate = async () => {
    try {
      const res = await downloadSalarySlipV2Template()
      saveAs(res.data, 'SalarySlipV2_UploadTemplate.xlsx')
    } catch (e) {
      message.error('Could not download the sample sheet')
    }
  }

  const handleExport = async () => {
    if (!viewMonth) return
    setExporting(true)
    try {
      const res = await exportSalarySlipV2Month(viewMonth)
      saveAs(res.data, `SalarySlipV2_${viewMonth}.xlsx`)
    } catch (e) {
      message.error('Could not export the month')
    } finally {
      setExporting(false)
    }
  }

  const beforeUpload = (file) => {
    if (!file.name.toLowerCase().endsWith('.xlsx')) {
      message.error('Only .xlsx files are supported')
      return Upload.LIST_IGNORE
    }
    setResult(null)
    return false // upload manually
  }

  const handleUpload = async () => {
    if (!uploadMonth) return message.warning('Pick the salary month first')
    if (fileList.length === 0) return message.warning('Choose an .xlsx file')

    const monthKey = toMonthKey(uploadMonth)
    setUploading(true)
    setResult(null)
    try {
      const res = await uploadSalarySlipV2(fileList[0].originFileObj, monthKey)
      setResult({
        ok: true,
        message: res?.message,
        unknownHeaders: res?.unknownHeaders || [],
        counts: { inserted: res?.inserted, updated: res?.updated, unchanged: res?.unchanged },
      })
      message.success(res?.message || 'Uploaded')
      setFileList([])
      await loadHistory()
      // jump the table to the month just uploaded
      setSearch('')
      setSearchText('')
      setPage(1)
      setViewMonth(monthKey)
      if (monthKey === viewMonth) loadMonth()
    } catch (e) {
      const d = e?.response?.data || {}
      setResult({
        ok: false,
        message: d.message || 'Upload failed',
        errors: d.errors || [],
        unknownHeaders: d.unknownHeaders || [],
      })
    } finally {
      setUploading(false)
    }
  }

  // ---------- table ----------
  const columns = useMemo(
    () => [
      {
        title: 'Employee',
        dataIndex: 'Ecode',
        fixed: 'left',
        width: 220,
        render: (_, r) => (
          <div style={{ lineHeight: 1.3 }}>
            <Text strong>{r.EmployeeName || '-'}</Text>
            <div>
              <Tag color="blue" style={{ marginTop: 2 }}>
                {r.Ecode}
              </Tag>
            </div>
          </div>
        ),
      },
      {
        title: 'Designation / Department',
        width: 200,
        render: (_, r) => (
          <div style={{ lineHeight: 1.3 }}>
            <div>{r.Designation || '-'}</div>
            <Text type="secondary" style={{ fontSize: 12 }}>
              {r.Department || ''}
            </Text>
          </div>
        ),
      },
      { title: 'Location', dataIndex: 'LocationName', width: 160, render: (v) => v || '-' },
      {
        title: 'Days',
        dataIndex: 'Payble_Days',
        width: 70,
        align: 'center',
        render: (v) => (v === null || v === undefined ? '-' : Number(v)),
      },
      { title: 'Gross Earnings', dataIndex: 'GrossEarningsAmount', width: 130, align: 'right', render: amt },
      {
        title: 'Deductions',
        dataIndex: 'GrossDeduction',
        width: 120,
        align: 'right',
        render: (v) => <span style={{ color: '#DC2626' }}>{amt(v)}</span>,
      },
      { title: 'Gross Pay', dataIndex: 'GrossNetPay', width: 120, align: 'right', render: amt },
      {
        title: 'Net Pay',
        dataIndex: 'FinalGrossEarnings_Netpay',
        width: 130,
        align: 'right',
        fixed: 'right',
        render: (v) => <Text strong style={{ color: '#047857' }}>{amt(v)}</Text>,
      },
    ],
    [],
  )

  const expandedRowRender = (r) => {
    const reimb =
      Number(r.Fuel_and_Maintenance || 0) +
      Number(r.Books_and_Periodicals || 0) +
      Number(r.Professional_Attire || 0) +
      Number(r.Driver_Wages || 0) +
      Number(r.Mobile_Bill || 0) +
      Number(r.Meal_Voucher || 0)
    return (
      <Row gutter={[16, 16]} style={{ padding: '4px 8px' }}>
        <Col xs={24} md={12} xl={6}>
          <DetailBlock
            title="Earnings (CTC / Actual)"
            items={[
              ['Basic', `${amt(r.BasicSalaryBud)} / ${amt(r.BasicSalary)}`],
              ['HRA', `${amt(r.HRABud)} / ${amt(r.HRA)}`],
              ['CCA', `${amt(r.CCABud)} / ${amt(r.CCA)}`],
              ['DA', `${amt(r.DABud)} / ${amt(r.DA)}`],
              ['Special Allowance', `${amt(r.SpecialAllowanceBud)} / ${amt(r.SpecialAllowance)}`],
              ['Incentive', amt(r.Incentive)],
              ['Extra Allowance', amt(r.ExtraAllowance)],
              ['Arrears', amt(r.Arrear)],
              ['Overtime', amt(r.Overtime)],
              ['Fooding Allowance', amt(r.FoodingAllowance)],
              ['Mobile Bill (Earning)', amt(r.MobileBillAllowance)],
            ]}
          />
        </Col>
        <Col xs={24} md={12} xl={6}>
          <DetailBlock
            title="Deductions"
            items={[
              ['EPF', amt(r.EPF)],
              ['ESIC', amt(r.ESIC)],
              ['TDS', amt(r.TDS)],
              ['PTax', amt(r.PTax)],
              ['LWF', amt(r.Lwf)],
              ['Loan', amt(r.Loan)],
              ['Cash Short / Diesel / Penalty', `${amt(r.CashShort)} / ${amt(r.DieselDeduction)} / ${amt(r.Penality)}`],
            ]}
          />
        </Col>
        <Col xs={24} md={12} xl={6}>
          <DetailBlock
            title="Reimbursement & Contributions"
            items={[
              ['Reimbursements (total)', amt(reimb)],
              ['Mobile / Meal', `${amt(r.Mobile_Bill)} / ${amt(r.Meal_Voucher)}`],
              ['Fuel & Maintenance', amt(r.Fuel_and_Maintenance)],
              ['Employer PF', amt(r.EC_PF)],
              ['Employer ESIC', amt(r.ERC_PF)],
              ['Employee VPF / EPS', `${amt(r.E_VPF)} / ${amt(r.EC_EPS)}`],
            ]}
          />
        </Col>
        <Col xs={24} md={12} xl={6}>
          <DetailBlock
            title="Employee & Leave"
            items={[
              ['Date of Joining', fmtDate(r.DateofJoining)],
              ['Bank', r.BankName || '-'],
              ['A/c No / IFSC', `${r.BankAccountNo || '-'} / ${r.IfscCode || '-'}`],
              ['PAN / UAN', `${r.PAN_NO || '-'} / ${r.UniversalAccountNumber || '-'}`],
              ['EL / CL taken', `${amt(r.EarnedLeaveUsed)} / ${amt(r.CasualLeaveUsed)}`],
              ['Uploaded', `${fmtDateTime(r.UploadedOn)} by ${r.UploadedBy || '-'}`],
            ]}
          />
        </Col>
      </Row>
    )
  }

  const errorColumns = [
    { title: 'Row', dataIndex: 'row', width: 70 },
    { title: 'Column', dataIndex: 'column', width: 160 },
    { title: 'Value', dataIndex: 'value', width: 160, render: (v) => String(v ?? '') },
    { title: 'Problem', dataIndex: 'message' },
  ]

  const uploadColumns = [
    { title: 'When', dataIndex: 'uploadedOn', width: 170, render: fmtDateTime },
    { title: 'Month', dataIndex: 'slipMonth', width: 80, render: (v) => <Tag color="geekblue">{v}</Tag> },
    { title: 'File', dataIndex: 'fileName', ellipsis: true },
    { title: 'Rows', dataIndex: 'rowsInFile', align: 'right', width: 70 },
    {
      title: 'New',
      dataIndex: 'inserted',
      align: 'right',
      width: 70,
      render: (v) => <Text style={{ color: '#047857' }}>{v}</Text>,
    },
    {
      title: 'Updated',
      dataIndex: 'updated',
      align: 'right',
      width: 80,
      render: (v) => <Text style={{ color: '#B45309' }}>{v}</Text>,
    },
    { title: 'Same', dataIndex: 'unchanged', align: 'right', width: 70 },
    { title: 'By', dataIndex: 'uploadedBy', width: 90 },
  ]

  const t = data.totals
  const monthInfo = history.months.find((m) => m.slipMonth === viewMonth)

  if (!pageAllowed) {
    return (
      <Result
        status="403"
        title="Not allowed"
        subTitle="Salary Slips V2 Upload has not been granted to your role in RBAC."
      />
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* ===== header ===== */}
      <div
        style={{
          borderRadius: 14,
          padding: '20px 24px',
          background: 'linear-gradient(120deg, #1E3A8A 0%, #2563EB 55%, #0EA5E9 100%)',
          color: '#fff',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
        }}
      >
        <div>
          <Title level={3} style={{ color: '#fff', margin: 0 }}>
            Salary Slips V2 – Upload
          </Title>
          <div style={{ opacity: 0.9, marginTop: 4 }}>
            Upload month-wise slip data. Existing employees are updated, new ones added –
            nothing is ever deleted.
          </div>
        </div>
        <Space wrap>
          <Button ghost icon={<DownloadOutlined />} onClick={handleTemplate}>
            Sample Sheet
          </Button>
          <Button
            ghost
            icon={<ReloadOutlined />}
            onClick={() => {
              loadHistory()
              loadMonth()
            }}
          >
            Refresh
          </Button>
        </Space>
      </div>

      {/* ===== upload ===== */}
      <Card
        bordered={false}
        style={{ borderRadius: 14, boxShadow: '0 1px 3px rgba(15, 23, 42, 0.08)' }}
        title={
          <Space>
            <CloudUploadOutlined style={{ color: '#2563EB' }} />
            <span>Upload month data</span>
          </Space>
        }
      >
        <Row gutter={[24, 16]}>
          <Col xs={24} lg={15}>
            <Space direction="vertical" size={12} style={{ width: '100%' }}>
              <Space wrap align="center">
                <Text strong>1. Salary month</Text>
                <DatePicker
                  picker="month"
                  format="MMM-YY"
                  value={uploadMonth}
                  onChange={setUploadMonth}
                  placeholder="Select month"
                  style={{ width: 160 }}
                />
                {uploadMonth && history.months.some((m) => m.slipMonth === toMonthKey(uploadMonth)) && (
                  <Tag color="orange" icon={<InfoCircleOutlined />}>
                    {toMonthKey(uploadMonth)} already has data – this upload will update it
                  </Tag>
                )}
              </Space>

              <div>
                <Text strong>2. Excel file</Text>
                <Dragger
                  accept=".xlsx"
                  maxCount={1}
                  beforeUpload={beforeUpload}
                  fileList={fileList}
                  onChange={({ fileList: l }) => setFileList(l.slice(-1))}
                  onRemove={() => setFileList([])}
                  style={{ marginTop: 8, borderRadius: 12, background: '#F8FAFC' }}
                >
                  <p className="ant-upload-drag-icon" style={{ marginBottom: 4 }}>
                    <FileExcelOutlined style={{ color: '#16A34A' }} />
                  </p>
                  <p className="ant-upload-text" style={{ marginBottom: 2 }}>
                    Click or drag the .xlsx file here
                  </p>
                  <p className="ant-upload-hint">
                    First sheet is read. Only Ecode is required – use the sample sheet.
                  </p>
                </Dragger>
              </div>

              <Button
                type="primary"
                size="large"
                icon={<CloudUploadOutlined />}
                loading={uploading}
                onClick={handleUpload}
                disabled={!uploadMonth || fileList.length === 0}
              >
                {uploading ? 'Uploading…' : '3. Upload'}
              </Button>

              {result && (
                <Alert
                  type={result.ok ? 'success' : 'error'}
                  showIcon
                  message={result.message}
                  description={
                    <>
                      {result.ok && result.counts && (
                        <Space wrap style={{ marginTop: 4 }}>
                          <Tag color="green">{result.counts.inserted} new</Tag>
                          <Tag color="gold">{result.counts.updated} updated</Tag>
                          <Tag>{result.counts.unchanged} unchanged</Tag>
                        </Space>
                      )}
                      {result.unknownHeaders?.length > 0 && (
                        <div style={{ marginTop: 4 }}>
                          Columns ignored (not recognised): {result.unknownHeaders.join(', ')}
                        </div>
                      )}
                    </>
                  }
                />
              )}

              {result && !result.ok && result.errors?.length > 0 && (
                <Table
                  size="small"
                  rowKey={(r, i) => `${r.row}-${r.column}-${i}`}
                  columns={errorColumns}
                  dataSource={result.errors}
                  pagination={{ pageSize: 8 }}
                  scroll={{ x: 600 }}
                />
              )}
            </Space>
          </Col>

          <Col xs={24} lg={9}>
            <div
              style={{
                background: '#F1F5F9',
                borderRadius: 12,
                padding: 16,
                height: '100%',
              }}
            >
              <Text strong>How the upload works</Text>
              {[
                'One row per employee; only Ecode is required.',
                'Blank name, bank, PAN, designation etc. are filled from the Employee Master.',
                'Blank totals (gross, deductions, gross pay, net pay) are calculated.',
                'Re-uploading a month UPDATES those employees and ADDS new ones. Employees not in the sheet keep their slip – nothing is deleted.',
                'Every overwritten value is kept in history.',
                'If any row has a problem, nothing is saved – the rows are listed to fix.',
              ].map((line) => (
                <div key={line} style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                  <CheckCircleFilled style={{ color: '#16A34A', marginTop: 3 }} />
                  <span style={{ color: '#334155' }}>{line}</span>
                </div>
              ))}
            </div>
          </Col>
        </Row>
      </Card>

      {/* ===== uploaded data ===== */}
      <Card
        bordered={false}
        style={{ borderRadius: 14, boxShadow: '0 1px 3px rgba(15, 23, 42, 0.08)' }}
        title={
          <Space>
            <TeamOutlined style={{ color: '#2563EB' }} />
            <span>Uploaded data</span>
            {viewMonth && <Tag color="blue">{viewMonth}</Tag>}
          </Space>
        }
        extra={
          <Space wrap>
            <Popconfirm
              title={`Delete ${selectedEcodes.length} selected employee(s) from ${viewMonth}?`}
              description="Their slips for this month disappear; the data stays in history."
              okText="Delete"
              okButtonProps={{ danger: true, loading: deleting }}
              onConfirm={handleDeleteSelected}
              disabled={selectedEcodes.length === 0}
            >
              <Button danger icon={<DeleteOutlined />} disabled={selectedEcodes.length === 0}>
                Delete selected{selectedEcodes.length ? ` (${selectedEcodes.length})` : ''}
              </Button>
            </Popconfirm>
            <Button
              danger
              type="primary"
              ghost
              icon={<DeleteOutlined />}
              disabled={!viewMonth || !monthInfo}
              onClick={() => {
                setMonthDeleteConfirm('')
                setMonthDeleteOpen(true)
              }}
            >
              Delete month
            </Button>
            <Button
              icon={<FileExcelOutlined />}
              onClick={handleExport}
              loading={exporting}
              disabled={!viewMonth || !data.total}
            >
              Export {viewMonth || ''}
            </Button>
          </Space>
        }
      >
        {history.months.length === 0 && !historyLoading ? (
          <Empty description="No month uploaded yet" />
        ) : (
          <>
            {/* month chips */}
            <Space wrap style={{ marginBottom: 16 }}>
              {history.months.map((m) => {
                const active = m.slipMonth === viewMonth
                return (
                  <Button
                    key={m.slipMonth}
                    type={active ? 'primary' : 'default'}
                    shape="round"
                    onClick={() => {
                      setViewMonth(m.slipMonth)
                      setPage(1)
                    }}
                  >
                    {m.slipMonth}
                    <Badge
                      count={m.employees}
                      overflowCount={99999}
                      showZero
                      style={{
                        marginLeft: 8,
                        background: active ? '#fff' : '#E2E8F0',
                        color: active ? '#1D4ED8' : '#334155',
                        boxShadow: 'none',
                      }}
                    />
                  </Button>
                )
              })}
            </Space>

            {/* summary cards */}
            <Row gutter={[12, 12]} style={{ marginBottom: 16 }}>
              <Col xs={12} md={8} xl={4}>
                <StatCard
                  icon={<TeamOutlined />}
                  label={search ? 'Employees (filtered)' : 'Employees'}
                  value={(t?.employees || 0).toLocaleString('en-IN')}
                  color="#2563EB"
                  sub={monthInfo ? `Last upload ${fmtDateTime(monthInfo.lastUploadOn)}` : null}
                />
              </Col>
              <Col xs={12} md={8} xl={4}>
                <StatCard icon={<WalletOutlined />} label="Gross Earnings" value={inr(t?.gross)} color="#7C3AED" />
              </Col>
              <Col xs={12} md={8} xl={4}>
                <StatCard
                  icon={<MinusCircleOutlined />}
                  label="Deductions"
                  value={inr(t?.deductions)}
                  color="#DC2626"
                />
              </Col>
              <Col xs={12} md={8} xl={4}>
                <StatCard icon={<BankOutlined />} label="Net Pay" value={inr(t?.netPay)} color="#059669" />
              </Col>
              <Col xs={12} md={8} xl={4}>
                <StatCard
                  icon={<SafetyCertificateOutlined />}
                  label="PF (Employee + Employer)"
                  value={inr((t?.employeePF || 0) + (t?.employerPF || 0))}
                  color="#D97706"
                  sub={`ESIC ${inr(t?.esic)}`}
                />
              </Col>
              <Col xs={12} md={8} xl={4}>
                <StatCard
                  icon={<EnvironmentOutlined />}
                  label="Locations"
                  value={(t?.locations || 0).toLocaleString('en-IN')}
                  color="#0891B2"
                  sub={`Reimb. ${inr(t?.reimbursements)}`}
                />
              </Col>
            </Row>

            {/* search */}
            <Input.Search
              allowClear
              enterButton={<SearchOutlined />}
              placeholder="Search ecode, name, location, department, designation"
              value={searchText}
              onChange={(e) => {
                setSearchText(e.target.value)
                if (!e.target.value) {
                  setSearch('')
                  setPage(1)
                }
              }}
              onSearch={(v) => {
                setSearch(v.trim())
                setPage(1)
              }}
              style={{ maxWidth: 460, marginBottom: 12 }}
            />

            <Table
              size="middle"
              rowKey="Ecode"
              loading={dataLoading}
              columns={columns}
              dataSource={data.rows}
              expandable={{ expandedRowRender }}
              rowSelection={{
                selectedRowKeys: selectedEcodes,
                onChange: (keys) => setSelectedEcodes(keys),
                preserveSelectedRowKeys: true,
              }}
              scroll={{ x: 1150 }}
              pagination={{
                current: page,
                pageSize,
                total: data.total,
                showSizeChanger: true,
                pageSizeOptions: [10, 20, 50, 100],
                showTotal: (total, range) => `${range[0]}-${range[1]} of ${total.toLocaleString('en-IN')}`,
                onChange: (p, s) => {
                  setPage(s !== pageSize ? 1 : p)
                  setPageSize(s)
                },
              }}
              locale={{ emptyText: <Empty description={search ? 'No match' : 'No data for this month'} /> }}
            />
          </>
        )}
      </Card>

      {/* ===== delete whole month ===== */}
      <Modal
        open={monthDeleteOpen}
        onCancel={() => setMonthDeleteOpen(false)}
        title={
          <Space>
            <ExclamationCircleFilled style={{ color: '#DC2626' }} />
            <span>Delete the whole month {viewMonth}?</span>
          </Space>
        }
        okText="Delete month"
        okButtonProps={{
          danger: true,
          loading: deleting,
          disabled: monthDeleteConfirm.trim().toLowerCase() !== String(viewMonth || '').toLowerCase(),
        }}
        onOk={handleDeleteMonth}
      >
        <p>
          All <Text strong>{(monthInfo?.employees || 0).toLocaleString('en-IN')}</Text> salary slips of{' '}
          <Text strong>{viewMonth}</Text> will be removed from the Salary Slips V2 page. The data stays
          in history and the delete is logged with your ecode and time.
        </p>
        <p style={{ marginBottom: 6 }}>
          Type <Text code>{viewMonth}</Text> to confirm:
        </p>
        <Input
          value={monthDeleteConfirm}
          onChange={(e) => setMonthDeleteConfirm(e.target.value)}
          placeholder={viewMonth || ''}
          onPressEnter={() => {
            if (monthDeleteConfirm.trim().toLowerCase() === String(viewMonth || '').toLowerCase())
              handleDeleteMonth()
          }}
        />
      </Modal>

      {/* ===== upload history ===== */}
      <Collapse
        bordered={false}
        style={{ borderRadius: 14, background: '#fff', boxShadow: '0 1px 3px rgba(15, 23, 42, 0.08)' }}
        items={[
          {
            key: 'h',
            label: (
              <Space>
                <Text strong>Upload history</Text>
                <Tooltip title="Last 50 uploads">
                  <Tag>{history.uploads.length}</Tag>
                </Tooltip>
              </Space>
            ),
            children: (
              <Table
                size="small"
                rowKey={(r, i) => `${r.uploadedOn}-${i}`}
                loading={historyLoading}
                columns={uploadColumns}
                dataSource={history.uploads}
                pagination={{ pageSize: 10 }}
                scroll={{ x: 760 }}
              />
            ),
          },
        ]}
      />
    </div>
  )
}
