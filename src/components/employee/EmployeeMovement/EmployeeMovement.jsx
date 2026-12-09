import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Col,
  DatePicker,
  Descriptions,
  Drawer,
  Empty,
  Form,
  Grid,
  Input,
  InputNumber,
  Modal,
  Pagination,
  Radio,
  Row,
  Select,
  Skeleton,
  Space,
  Spin,
  Table,
  Tabs,
  Tag,
  Timeline,
  Tooltip,
  Typography,
  message,
} from 'antd'
import { DownloadOutlined, EyeOutlined, ReloadOutlined, StepForwardOutlined } from '@ant-design/icons'
import { ToastContainer, toast } from 'react-toastify'
import 'react-toastify/dist/ReactToastify.css'
import dayjs from 'dayjs'
import * as XLSX from 'xlsx'
import { useSelector } from 'react-redux'
import { useWatch } from 'antd/es/form/Form'
import SubDepartmentCascade from '../../shared/SubDepartmentCascade'
import {
  searchEmployeeDropdown,
  getEmployeeMovementMe,
  getEmployeeMovementReport,
  getEmployeeMovementPreview,
  checkEmployeeMovementSeat,
  createEmployeeMovement,
  getEmployeeMovementList,
  getEmployeeMovement,
  actOnEmployeeMovement,
  cancelEmployeeMovement,
  getEmployeeMovementHistory,
  applyDueEmployeeMovements,
  getEmployeeMovementLocationHead,
  getDepartmentHods,
  setDepartmentHod,
} from '../../../services/Services'

/**
 * Employee Movement (/employees/employee-movement) -- BRD: Employee_Movement_BRD.docx.
 *
 * One request per employee covers any mix of Location / Department (+SD1-SD3) /
 * Reporting Manager / Designation changes. It then goes step by step through the
 * approval matrix in tblEmployeeMovementStepConfig:
 *   Current RM release -> New RM acceptance -> HRBP (BGT seat check) -> HR Head -> HR "Apply".
 * "Apply" (on/after the effective date) writes the change to the Employee Master; the
 * change then shows in the Employee Change Log. Backend: EmployeeMovementController.
 */

const { Text } = Typography

const REQUEST_STATUS = {
  4: { label: 'Pending', color: 'gold' },
  1: { label: 'Approved – applies on effective date', color: 'green' },
  6: { label: 'Completed', color: 'green' },
  2: { label: 'Rejected', color: 'red' },
  7: { label: 'Cancelled', color: 'default' },
}

const STEP_STATUS = {
  0: { label: 'Waiting', color: 'gray' },
  4: { label: 'Pending', color: 'gold' },
  1: { label: 'Approved', color: 'green' },
  2: { label: 'Rejected', color: 'red' },
  9: { label: 'Skipped / Closed', color: 'gray' },
}

const CHANGE_TYPES = [
  { value: 'L', label: 'Location' },
  { value: 'D', label: 'Department' },
  { value: 'R', label: 'Reporting Manager' },
  { value: 'G', label: 'Designation' },
]

// BRD 3.1 STEP-2: releasing head confirms handover before approving a location move.
const HANDOVER_ITEMS = [
  { key: 'cash', label: 'Cash handed over' },
  { key: 'keys', label: 'Keys handed over' },
  { key: 'stock', label: 'Stock handed over' },
  { key: 'assets', label: 'Assets handed over' },
  { key: 'pendingTasks', label: 'Pending tasks handed over' },
  { key: 'noLpCase', label: 'No open cash shortage / LP case' },
]

const REASONS = ['Business requirement', 'Restructure', 'Promotion', 'Re-designation', 'Employee request', 'RM transfer / exit', 'New store opening', 'Store closure']

const fmtDate = (v) => (v ? dayjs(v).format('DD-MMM-YYYY') : '-')
const fmtDateTime = (v) => (v ? dayjs(v).format('DD-MMM-YYYY HH:mm') : '')
const statusTag = (map, id) => {
  const s = map[id] || { label: String(id ?? '-'), color: 'default' }
  return <Tag color={s.color}>{s.label}</Tag>
}
const apiError = (e, fallback) => e?.response?.data?.message || fallback

// Same responsive rule as the Geofence / Regularize request pages.
const useIsMobile = () => {
  const screens = Grid.useBreakpoint()
  return !screens.md
}

// Table props shared with the Geofence / Regularize request tables (tableCommonProps there).
const useTableCommonProps = () => {
  const { theme } = useSelector((state) => state.ui || {})
  const isMobile = useIsMobile()
  return {
    bordered: true,
    className: theme === 'dark' ? 'dark-theme' : '',
    size: isMobile ? 'small' : 'middle',
    sticky: { offsetHeader: 0 },
    scroll: { x: 'max-content', y: isMobile ? 360 : 'calc(100vh - 160px)' },
  }
}

// Toolbar in the same layout as TableToolbar / TableBulkActionIcons on the Geofence / Regularize
// request pages: count pills on the left; extra buttons + "Search in table..." on the right.
const TableToolbar = ({ items, handleSearch, searchPlaceholder = 'Search in table...', children }) => {
  const { theme } = useSelector((state) => state.ui || {})
  const isMobile = useIsMobile()
  return (
    <div style={{ padding: 5, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
      <Space wrap>
        {(items || []).map(({ name, count }) => (
          <div
            key={name}
            style={{ border: '2px solid #ccc', padding: 3, borderRadius: 10, display: 'flex', justifyContent: 'center' }}
            className={theme === 'dark' ? 'dark-theme' : ''}
          >
            <span style={{ fontSize: 12, padding: '0 8px' }}>
              {count} {name}
            </span>
          </div>
        ))}
      </Space>
      <div
        style={{
          marginLeft: 'auto',
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 8,
          width: isMobile ? '100%' : 'auto',
        }}
      >
        {React.Children.toArray(children).map((c, i) => (
          <div key={i} style={{ flex: '0 0 auto' }}>
            {c}
          </div>
        ))}
        <div style={{ width: isMobile ? '100%' : 300 }}>
          <Input.Search placeholder={searchPlaceholder} allowClear onChange={handleSearch} style={{ width: '100%' }} />
        </div>
      </div>
    </div>
  )
}

// BGT seat allotted at HR Head approval (List rows: SeatAllotStatus / SeatAllotNo / SeatAllotRemarks).
// null status = not yet approved by HR Head.
const seatAllot = (r) => {
  const st = String(r?.SeatAllotStatus || '')
    .trim()
    .toUpperCase()
  if (!st) return null
  if (st === 'ALLOTTED') return { text: r.SeatAllotNo || 'Allotted', color: 'green', no: '' }
  if (st === 'EXCESS') return { text: 'Excess', color: 'volcano', no: '' }
  if (st === 'NOT REQUIRED') return { text: 'Not required', color: 'default', no: r.SeatAllotNo || '' }
  return { text: st, color: 'default', no: r.SeatAllotNo || '' }
}
const seatAllotText = (r) => {
  const s = seatAllot(r)
  return s ? [s.text, s.no].filter(Boolean).join(' ') : ''
}
const SeatAllotCell = ({ row }) => {
  const s = seatAllot(row)
  if (!s) return '-'
  const cell = (
    <span>
      <Tag color={s.color}>{s.text}</Tag>
      {s.no && <span style={{ fontSize: 12 }}>{s.no}</span>}
    </span>
  )
  return row.SeatAllotRemarks ? <Tooltip title={row.SeatAllotRemarks}>{cell}</Tooltip> : cell
}
// current (Employee Master) store / location; the Report rows carry them as CurStCode / CurLocationName
const curStCode = (r) => r.CurrentStCode ?? r.CurStCode ?? ''
const curLocationName = (r) => r.CurrentLocationName ?? r.CurLocationName ?? ''

// "HM56 · MORENA" etc.
const locLabel = (name, st) => [st, name].filter(Boolean).join(' · ') || '-'
const sdLabel = (r, side) =>
  [r[`${side}SubDepartment1Name`], r[`${side}SubDepartment2Name`], r[`${side}SubDepartment3Name`]].filter(Boolean).join(' / ')

// From -> To lines for a request row (only what changes).
const changeLines = (r) => {
  const out = []
  if (r.IsLocationChange)
    out.push([
      r.LocationTransferType === 'TEMPORARY' ? `Location · Temporary till ${fmtDate(r.TempToDate)}` : 'Location · Permanent',
      locLabel(r.FromLocationName, r.FromStCode),
      locLabel(r.ToLocationName, r.ToStCode),
    ])
  if (r.IsDeptChange) {
    const f = [r.FromDepartmentName, sdLabel(r, 'From')].filter(Boolean).join(' › ')
    const t = [r.ToDepartmentName, sdLabel(r, 'To')].filter(Boolean).join(' › ')
    out.push(['Department', f || '-', t || '-'])
  }
  if (r.IsRMChange)
    out.push([
      'Reporting Manager',
      r.FromReportHeadEcode ? `${r.FromReportHeadName || ''} (${r.FromReportHeadEcode})` : '-',
      `${r.ToReportHeadName || ''} (${r.ToReportHeadEcode})`,
    ])
  if (r.IsDesignationChange) out.push(['Designation', r.FromDesignationName || '-', r.ToDesignationName || '-'])
  return out
}

const ChangeSummary = ({ row }) => (
  <Space direction="vertical" size={0}>
    {changeLines(row).map(([k, f, t]) => (
      <span key={k}>
        <Tag color="purple" style={{ marginRight: 6 }}>
          {k}
        </Tag>
        <Text type="secondary">{f}</Text> → <Text strong>{t}</Text>
      </span>
    ))}
  </Space>
)

const approverText = (r) => {
  if (!r.CurrentStepId) return '-'
  if ((r.CurrentApproverType || '').toUpperCase() === 'ROLE') return `Role: ${r.CurrentApproverRole}`
  return `${r.CurrentApproverName || ''} (${r.CurrentApproverEcode || '-'})`
}

// Debounced employee search Select; value = Ecode.
const EmployeePicker = ({ value, onChange, placeholder, onPicked, disabled }) => {
  const [text, setText] = useState('')
  const [options, setOptions] = useState([])
  const [searching, setSearching] = useState(false)

  useEffect(() => {
    if (text.trim().length < 2) {
      setOptions([])
      return undefined
    }
    setSearching(true)
    const t = setTimeout(async () => {
      try {
        const res = await searchEmployeeDropdown(text.trim())
        setOptions(res?.data?.employees || [])
      } catch (e) {
        setOptions([])
      } finally {
        setSearching(false)
      }
    }, 500)
    return () => clearTimeout(t)
  }, [text])

  return (
    <Select
      showSearch
      allowClear
      disabled={disabled}
      value={value}
      placeholder={placeholder || 'Type E-code or name (min 2 chars)'}
      filterOption={false}
      onSearch={setText}
      onChange={(v) => {
        onChange?.(v)
        onPicked?.(v)
      }}
      notFoundContent={searching ? <Spin size="small" /> : text.trim().length < 2 ? null : 'No match'}
      options={options.map((e) => ({
        value: e.ecode,
        label: `${e.ecode} - ${(e.fullName || '').replace(/\s+/g, ' ')}${e.designationName ? ` (${e.designationName})` : ''}${e.stCode ? ` · ${e.stCode}` : ''}`,
      }))}
    />
  )
}

// ======================================================================= Raise tab
// selfEcode: set for the plain Employee role -- they raise for themselves only.
const RaiseRequest = ({ onRaised, selfEcode }) => {
  const [form] = Form.useForm()
  const { Designation, Location, Department } = useSelector((state) => state.dropdown.response || {})

  const [current, setCurrent] = useState(null)
  const [openRequest, setOpenRequest] = useState(null)
  const [hierarchy, setHierarchy] = useState(null)
  const [receivingHead, setReceivingHead] = useState(null)
  const [loadingEmp, setLoadingEmp] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [seat, setSeat] = useState(null)
  const [seatLoading, setSeatLoading] = useState(false)

  const types = useWatch('types', form) || []
  const toLocationId = useWatch('toLocationId', form)
  const toDepartmentId = useWatch('toDepartmentId', form)
  const sd1 = useWatch('subDepartmentId1', form)
  const sd2 = useWatch('subDepartmentId2', form)
  const sd3 = useWatch('subDepartmentId3', form)
  const toDesignationId = useWatch('toDesignationId', form)
  const locationTransferType = useWatch('locationTransferType', form)
  const effectiveDate = useWatch('effectiveDate', form)
  const isTempLoc = types.includes('L') && locationTransferType === 'TEMPORARY'

  const has = (t) => types.includes(t)

  const loadEmployee = async (ecode) => {
    setCurrent(null)
    setOpenRequest(null)
    setHierarchy(null)
    setReceivingHead(null)
    setSeat(null)
    if (!ecode) return
    setLoadingEmp(true)
    try {
      const res = await getEmployeeMovementPreview(ecode)
      const emp = res?.data?.employee
      setCurrent(emp)
      setOpenRequest(res?.data?.openRequest || null)
      setHierarchy(res?.data?.hierarchy || null)
      form.setFieldsValue({
        toLocationId: emp?.LocationId ?? undefined,
        toDepartmentId: emp?.DepartmentId ?? undefined,
        toDesignationId: emp?.DesignationId ?? undefined,
      })
      // let the cascade load level-1 first, then prefill the current sub-departments
      setTimeout(
        () =>
          form.setFieldsValue({
            subDepartmentId1: emp?.SubDepartmentId1 ?? undefined,
            subDepartmentId2: emp?.SubDepartmentId2 ?? undefined,
            subDepartmentId3: emp?.SubDepartmentId3 ?? undefined,
          }),
        300,
      )
    } catch (e) {
      message.error(apiError(e, 'Could not load that employee.'))
    } finally {
      setLoadingEmp(false)
    }
  }

  // Receiving approver for the new location (CM of the store / department HOD for Head Office).
  useEffect(() => {
    if (!current || !types.includes('L') || !toLocationId || toLocationId === current.LocationId) {
      setReceivingHead(null)
      return undefined
    }
    const dept = types.includes('D') ? toDepartmentId : current.DepartmentId
    let alive = true
    getEmployeeMovementLocationHead(toLocationId, dept)
      .then((r) => alive && setReceivingHead(r?.data || null))
      .catch(() => alive && setReceivingHead(null))
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, types, toLocationId, toDepartmentId])

  // Approval chain the request will follow (HR sheet), shown before raising.
  const approverChain = useMemo(() => {
    if (!current || !hierarchy) return []
    const who = (ecode, name, error) => (ecode ? `${name || ''} (${ecode})` : null) || { error }
    const chain = []
    if (types.includes('D') || types.includes('R'))
      chain.push({ step: 'Release (current RM)', who: current.ReportHeadEcode ? `${current.ReportHeadName || ''} (${current.ReportHeadEcode})` : { error: 'No reporting manager' } })
    if (types.includes('L')) {
      chain.push({
        step: hierarchy.isHeadOffice ? 'Releasing HOD' : 'Releasing CM',
        who: who(hierarchy.releasingHead, hierarchy.releasingHeadName, hierarchy.releasingHeadError),
      })
    }
    if (types.includes('R')) chain.push({ step: 'Acceptance (new RM)', who: 'new reporting manager' })
    if (types.includes('L') && toLocationId && toLocationId !== current.LocationId && receivingHead)
      chain.push({
        step: receivingHead.isHeadOffice ? 'Receiving HOD' : 'Receiving CM',
        who: who(receivingHead.ecode, receivingHead.name, receivingHead.error),
      })
    if (types.includes('G'))
      chain.push({
        step: hierarchy.isHeadOffice ? 'Designation (RM)' : 'Designation (ZM)',
        who: who(hierarchy.designationHead, hierarchy.designationHeadName, hierarchy.designationHeadError),
      })
    chain.push({ step: 'Final', who: 'HR Head' })
    return chain
  }, [current, hierarchy, receivingHead, types, toLocationId])

  // Target seat pool (store + dept + designation); seat check only when it differs from today's.
  const target = useMemo(() => {
    if (!current) return null
    // a temporary posting keeps the home seat
    const loc = has('L') && !isTempLoc ? toLocationId : current.LocationId
    const dept = has('D') ? toDepartmentId : current.DepartmentId
    const desg = has('G') ? toDesignationId : current.DesignationId
    if (!loc || !dept || !desg) return null
    if (loc === current.LocationId && dept === current.DepartmentId && desg === current.DesignationId) return null
    return {
      locationId: loc,
      departmentId: dept,
      designationId: desg,
      subDepartmentId1: has('D') ? sd1 || null : current.SubDepartmentId1,
      subDepartmentId2: has('D') ? sd2 || null : current.SubDepartmentId2,
      subDepartmentId3: has('D') ? sd3 || null : current.SubDepartmentId3,
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current, types, isTempLoc, toLocationId, toDepartmentId, toDesignationId, sd1, sd2, sd3])

  useEffect(() => {
    if (!target) {
      setSeat(null)
      return undefined
    }
    const t = setTimeout(async () => {
      setSeatLoading(true)
      try {
        const res = await checkEmployeeMovementSeat(target)
        setSeat(res?.data || null)
      } catch (e) {
        setSeat(null)
      } finally {
        setSeatLoading(false)
      }
    }, 400)
    return () => clearTimeout(t)
  }, [target])

  const handleFinish = async (v) => {
    if (!current) return message.warning('Select an employee first.')
    if (!types.length) return message.warning('Tick at least one change type.')
    const payload = {
      ecode: current.Ecode,
      toLocationId: has('L') ? v.toLocationId : null,
      locationTransferType: has('L') ? v.locationTransferType || 'PERMANENT' : null,
      tempToDate: isTempLoc && v.tempToDate ? v.tempToDate.format('YYYY-MM-DD') : null,
      toDepartmentId: has('D') ? v.toDepartmentId : null,
      toSubDepartmentId1: has('D') ? v.subDepartmentId1 || null : null,
      toSubDepartmentId2: has('D') ? v.subDepartmentId2 || null : null,
      toSubDepartmentId3: has('D') ? v.subDepartmentId3 || null : null,
      toDesignationId: has('G') ? v.toDesignationId : null,
      toReportHeadEcode: has('R') ? v.toReportHeadEcode : null,
      effectiveDate: v.effectiveDate.format('YYYY-MM-DD'),
      reason: [v.reasonType, v.reason].filter(Boolean).join(' - '),
      proposedCTC: has('G') ? v.proposedCTC ?? null : null,
      remarks: v.remarks || null,
    }
    setSubmitting(true)
    try {
      const res = await createEmployeeMovement(payload)
      message.success(res?.message || 'Request raised.')
      ;(res?.data?.warnings || []).forEach((w) => message.warning(w, 8))
      form.resetFields()
      setCurrent(null)
      setOpenRequest(null)
      setSeat(null)
      onRaised?.()
    } catch (e) {
      message.error(apiError(e, 'Could not raise the request.'))
    } finally {
      setSubmitting(false)
    }
  }

  useEffect(() => {
    if (!selfEcode) return
    form.setFieldsValue({ ecode: selfEcode })
    loadEmployee(selfEcode)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selfEcode])

  const sameNote = (label) => <Text type="secondary">{label}</Text>

  return (
    <Form form={form} layout="vertical" onFinish={handleFinish} initialValues={{ types: [], effectiveDate: dayjs(), locationTransferType: 'PERMANENT' }}>
      <Row gutter={16}>
        <Col xs={24} md={12}>
          <Form.Item label="Employee" name="ecode" rules={[{ required: true, message: 'Select the employee' }]}>
            {selfEcode ? <Input disabled /> : <EmployeePicker onPicked={loadEmployee} />}
          </Form.Item>
        </Col>
      </Row>

      <Spin spinning={loadingEmp}>
        {current && (
          <>
            <Descriptions size="small" bordered column={{ xs: 1, sm: 2, md: 3 }} title="Current details" style={{ marginBottom: 16 }}>
              <Descriptions.Item label="Employee">
                {current.Ecode} - {current.FullName}
              </Descriptions.Item>
              <Descriptions.Item label="Location">{locLabel(current.LocationName, current.STCode)}</Descriptions.Item>
              <Descriptions.Item label="Department">
                {[current.DepartmentName, [current.SubDepartment1Name, current.SubDepartment2Name, current.SubDepartment3Name].filter(Boolean).join(' / ')]
                  .filter(Boolean)
                  .join(' › ') || '-'}
              </Descriptions.Item>
              <Descriptions.Item label="Designation">{current.DesignationName || '-'}</Descriptions.Item>
              <Descriptions.Item label="Reporting Manager">
                {current.ReportHeadEcode ? `${current.ReportHeadName || ''} (${current.ReportHeadEcode})` : '-'}
              </Descriptions.Item>
            </Descriptions>

            {openRequest && (
              <Alert
                type="warning"
                showIcon
                style={{ marginBottom: 16 }}
                message={`This employee already has an open request (${openRequest.RequestNo}). Only one request per employee is allowed -- cancel it to raise a new one covering all changes.`}
              />
            )}

            <Form.Item
              label="What changes? (tick everything that changes -- one request covers all)"
              name="types"
              rules={[{ required: true, type: 'array', min: 1, message: 'Tick at least one change' }]}
            >
              <Checkbox.Group
                options={CHANGE_TYPES.map((o) => ({
                  ...o,
                  // HR sheet: a designation change does not carry a location transfer.
                  disabled: (o.value === 'L' && types.includes('G')) || (o.value === 'G' && types.includes('L')),
                }))}
              />
            </Form.Item>

            <Row gutter={16}>
              {has('L') && (
                <Col xs={24} md={8}>
                  <Form.Item label="Location transfer type" name="locationTransferType" rules={[{ required: true, message: 'Pick the transfer type' }]}>
                    <Radio.Group
                      optionType="button"
                      buttonStyle="solid"
                      options={[
                        { value: 'PERMANENT', label: 'Permanent' },
                        { value: 'TEMPORARY', label: 'Temporary' },
                      ]}
                    />
                  </Form.Item>
                </Col>
              )}
              {isTempLoc && (
                <Col xs={24} md={8}>
                  <Form.Item
                    label="Temporary till"
                    name="tempToDate"
                    rules={[{ required: true, message: 'Pick the last day of the temporary posting' }]}
                    extra="Home store stays the same; the employee is posted to the new store for this period."
                  >
                    <DatePicker
                      format="DD-MMM-YYYY"
                      style={{ width: '100%' }}
                      disabledDate={(d) => d && d < (effectiveDate ? effectiveDate.startOf('day') : dayjs().startOf('day'))}
                    />
                  </Form.Item>
                </Col>
              )}
              {has('L') && (
                <Col xs={24} md={8}>
                  <Form.Item label={isTempLoc ? 'Temporary Location' : 'New Location'} name="toLocationId" rules={[{ required: true, message: 'Select the new location' }]}>
                    <Select
                      showSearch
                      optionFilterProp="label"
                      placeholder="Store / office"
                      options={(Location || []).map((l) => ({ value: l.locationId, label: l.locationName }))}
                    />
                  </Form.Item>
                </Col>
              )}
              {has('G') && (
                <Col xs={24} md={8}>
                  <Form.Item label="New Designation" name="toDesignationId" rules={[{ required: true, message: 'Select the new designation' }]}>
                    <Select
                      showSearch
                      optionFilterProp="label"
                      placeholder="Designation"
                      options={(Designation || []).map((d) => ({ value: d.designationId, label: d.designationName }))}
                    />
                  </Form.Item>
                </Col>
              )}
              {has('R') && (
                <Col xs={24} md={8}>
                  <Form.Item label="New Reporting Manager" name="toReportHeadEcode" rules={[{ required: true, message: 'Select the new RM' }]}>
                    <EmployeePicker placeholder="Search the new RM" />
                  </Form.Item>
                </Col>
              )}
            </Row>

            {/* Department + cascade stay mounted (hidden) so the prefill keeps the current SDs. */}
            <Row gutter={16} style={{ display: has('D') ? undefined : 'none' }}>
              <Col xs={24} md={8}>
                <Form.Item label="New Department" name="toDepartmentId" rules={[{ required: has('D'), message: 'Select the new department' }]}>
                  <Select
                    showSearch
                    optionFilterProp="label"
                    placeholder="Department"
                    options={(Department || []).map((d) => ({ value: d.departmentId, label: d.departmentName }))}
                  />
                </Form.Item>
              </Col>
              <SubDepartmentCascade form={form} departmentName={['toDepartmentId']} namePrefix={[]} />
            </Row>

            {(types.includes('L') || types.includes('G')) && (
              <Text type="secondary" style={{ display: 'block', marginBottom: 8 }}>
                A designation change and a location transfer are raised as separate requests.
              </Text>
            )}
            {types.length > 0 && approverChain.length > 0 && (
              <Alert
                style={{ marginBottom: 16 }}
                showIcon
                type={approverChain.some((a) => a.who && a.who.error) ? 'error' : 'info'}
                message="Approvers"
                description={
                  <Space wrap size={4}>
                    {approverChain.map((a, i) => (
                      <span key={a.step}>
                        {i > 0 && <Text type="secondary"> → </Text>}
                        <Text strong>{a.step}:</Text>{' '}
                        {a.who && a.who.error ? <Text type="danger">{a.who.error}</Text> : <Text>{a.who}</Text>}
                      </span>
                    ))}
                  </Space>
                }
              />
            )}
            {target && (
              <Alert
                style={{ marginBottom: 16 }}
                showIcon
                type={seatLoading ? 'info' : seat?.IsAvailable ? 'success' : 'warning'}
                message={
                  seatLoading
                    ? 'Checking BGT seat…'
                    : seat
                      ? seat.IsAvailable
                        ? `BGT seat available at the target -- budget ${seat.SeatBudget}, occupied ${seat.Occupied}, vacancy ${seat.Vacancy}.`
                        : `No vacant BGT seat at the target (budget ${seat.SeatBudget ?? 0}, occupied ${seat.Occupied ?? 0}). You can still raise it -- HR Head can approve; if there is no vacant BGT seat, the employee will be marked Excess.`
                      : 'Could not check the BGT seat.'
                }
              />
            )}
            {!target && types.length > 0 && sameNote("Seat pool (store + department + designation) does not change -- at HR Head approval the BGT check confirms the employee's current seat is within budget.")}

            <Row gutter={16} style={{ marginTop: 8 }}>
              <Col xs={24} md={8}>
                <Form.Item label="Effective Date" name="effectiveDate" rules={[{ required: true, message: 'Pick the effective date' }]}>
                  <DatePicker format="DD-MMM-YYYY" style={{ width: '100%' }} disabledDate={(d) => d && d < dayjs().startOf('day')} />
                </Form.Item>
              </Col>
              <Col xs={24} md={8}>
                <Form.Item label="Reason" name="reasonType" rules={[{ required: true, message: 'Select a reason' }]}>
                  <Select placeholder="Reason" options={REASONS.map((r) => ({ value: r, label: r }))} />
                </Form.Item>
              </Col>
              {has('G') && (
                <Col xs={24} md={8}>
                  <Form.Item label="Proposed CTC (monthly, for record)" name="proposedCTC">
                    <InputNumber min={0} style={{ width: '100%' }} placeholder="Optional" />
                  </Form.Item>
                </Col>
              )}
            </Row>
            <Row gutter={16}>
              <Col xs={24} md={12}>
                <Form.Item label="Reason details" name="reason">
                  <Input.TextArea rows={2} maxLength={400} placeholder="e.g. justification / appraisal rating" />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item label="Remarks" name="remarks">
                  <Input.TextArea rows={2} maxLength={1000} />
                </Form.Item>
              </Col>
            </Row>
            <Button type="primary" htmlType="submit" loading={submitting} disabled={!!openRequest}>
              Raise Movement Request
            </Button>
          </>
        )}
      </Spin>
    </Form>
  )
}

// Approval trail (one Timeline item per step) -- used by the detail drawer and the History tab.
const StepTrail = ({ steps }) => (
    <Timeline
      items={(steps || []).map((s) => {
        let checklist = null
        try {
          checklist = s.ChecklistJson ? JSON.parse(s.ChecklistJson) : null
        } catch (e) {
          checklist = null
        }
        return {
          color: STEP_STATUS[s.StatusId]?.color === 'gold' ? 'orange' : STEP_STATUS[s.StatusId]?.color || 'gray',
          children: (
            <div>
              <Text strong>
                {s.StepNo}. {s.StepName}
              </Text>{' '}
              {statusTag(STEP_STATUS, s.StatusId)}
              <div>
                <Text type="secondary">
                  Approver: {s.ApproverType === 'ROLE' ? `Role ${s.ApproverRole}` : `${s.ApproverName || ''} (${s.ApproverEcode || '-'})`}
                </Text>
              </div>
              {s.ActionOn && (s.StatusId === 1 || s.StatusId === 2) && (
                <div>
                  <Text type="secondary">
                    By {s.ActionByName || s.ActionBy} on {fmtDateTime(s.ActionOn)}
                  </Text>
                </div>
              )}
              {s.Remarks && <div>“{s.Remarks}”</div>}
              {checklist && (
                <div>
                  {HANDOVER_ITEMS.filter((h) => checklist[h.key]).map((h) => (
                    <Tag key={h.key} color="green">
                      ✓ {h.label}
                    </Tag>
                  ))}
                </div>
              )}
            </div>
          ),
        }
      })}
    />
)

// ======================================================================= detail drawer
const MovementDrawer = ({ id, open, onClose, onChanged, onAct }) => {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(false)

  const load = useCallback(async () => {
    if (!id) return
    setLoading(true)
    try {
      const res = await getEmployeeMovement(id)
      setData(res?.data || null)
    } catch (e) {
      message.error(apiError(e, 'Could not load the request.'))
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => {
    if (open) load()
  }, [open, load])

  const req = data?.request
  const seat = useMemo(() => {
    try {
      return req?.SeatCheckJson ? JSON.parse(req.SeatCheckJson) : null
    } catch (e) {
      return null
    }
  }, [req])

  const handleCancel = () => {
    let remarks = ''
    Modal.confirm({
      title: `Cancel ${req.RequestNo}?`,
      content: <Input.TextArea rows={2} placeholder="Reason for cancelling" onChange={(e) => (remarks = e.target.value)} />,
      okText: 'Cancel request',
      okButtonProps: { danger: true },
      cancelText: 'Keep',
      onOk: async () => {
        try {
          const res = await cancelEmployeeMovement(req.Id, remarks)
          message.success(res?.message || 'Cancelled.')
          onChanged?.()
          load()
        } catch (e) {
          message.error(apiError(e, 'Could not cancel.'))
        }
      },
    })
  }

  return (
    <Drawer width={720} open={open} onClose={onClose} title={req ? `${req.RequestNo} · ${req.Ecode} - ${req.EmployeeName}` : 'Movement request'}>
      <Spin spinning={loading}>
        {req && (
          <>
            <Space style={{ marginBottom: 12 }} wrap>
              {statusTag(REQUEST_STATUS, req.StatusId)}
              <Text>Effective: {fmtDate(req.EffectiveDate)}</Text>
              {req.canAct && (
                <>
                  <Button type="primary" onClick={() => onAct(req, 'approve')}>
                    {req.CurrentStepCode === 'APPLY' ? 'Apply to Employee Master' : 'Approve'}
                  </Button>
                  <Button danger onClick={() => onAct(req, 'reject')}>
                    Reject
                  </Button>
                </>
              )}
              {req.canCancel && <Button onClick={handleCancel}>Cancel request</Button>}
            </Space>

            <Descriptions size="small" bordered column={1} style={{ marginBottom: 16 }}>
              {changeLines(req).map(([k, f, t]) => (
                <Descriptions.Item key={k} label={k}>
                  <Text type="secondary">{f}</Text> → <Text strong>{t}</Text>
                </Descriptions.Item>
              ))}
              <Descriptions.Item label="Reason">{req.Reason}</Descriptions.Item>
              {req.ProposedCTC != null && <Descriptions.Item label="Proposed CTC">{Number(req.ProposedCTC).toLocaleString('en-IN')}</Descriptions.Item>}
              {req.Remarks && <Descriptions.Item label="Remarks">{req.Remarks}</Descriptions.Item>}
              <Descriptions.Item label="Raised by">
                {req.CreatedByName ? `${req.CreatedByName} (${req.CreatedByEcode})` : req.CreatedBy} on {fmtDateTime(req.CreatedOn)}
              </Descriptions.Item>
              {seat && (
                <Descriptions.Item label="BGT seat check">
                  {seat.IsAvailable ? <Tag color="green">Available</Tag> : <Tag color="red">No vacant seat</Tag>} budget {seat.SeatBudget ?? 0} · occupied{' '}
                  {seat.Occupied ?? 0} · vacancy {seat.Vacancy ?? 0}
                </Descriptions.Item>
              )}
              {req.AppliedOn && <Descriptions.Item label="Applied to master">{fmtDateTime(req.AppliedOn)}</Descriptions.Item>}
            </Descriptions>

            <Typography.Title level={5}>Approval trail</Typography.Title>
            <StepTrail steps={data.steps} />
          </>
        )}
      </Spin>
    </Drawer>
  )
}

// ======================================================================= list tab
// Same table look as the Geofence / Regularize request pages (TableToolbar + bordered AntD Table).
// One row per change (Location / Designation / RM / Department) with the employee, approval-pending
// and ageing cells merged per request.
const shortText = (text, n = 15) =>
  text ? (
    <Tooltip title={text}>
      <span>{text.length > n ? `${text.slice(0, n)}...` : text}</span>
    </Tooltip>
  ) : (
    ''
  )

// Approval level a step is with, in full, by role (store = Cluster / Zonal Manager, Head Office =
// HOD / RM -- same rule the backend uses to pick the approver).
const approvalCode = (stepCode, r) => {
  const ho = (st) => (st || '').toUpperCase().startsWith('RH')
  switch (stepCode) {
    case 'RELEASE':
      return 'Current Reporting Manager (Release)'
    case 'LOC_RELEASE':
      return ho(r.FromStCode) ? 'Transferring HOD' : 'Transferring Cluster Manager'
    case 'ACCEPT':
      return 'New Reporting Manager (Acceptance)'
    case 'LOC_RECEIVE':
      return ho(r.ToStCode) ? 'Receiving HOD' : 'Receiving Cluster Manager'
    case 'DESIG_HEAD':
      return ho(r.FromStCode) ? 'Reporting Manager (Designation Approval)' : 'Zonal Manager (Designation Approval)'
    case 'HR_HEAD':
      return 'HR Head (Budget Seat Check)'
    case 'APPLY':
      return 'HR (Apply to Employee Master)'
    case 'HRBP':
      return 'HR Business Partner (Validation)'
    default:
      return stepCode || ''
  }
}

const rmText = (name, ecode) => (ecode ? `${(name || '').replace(/\s+/g, ' ').trim()}-${ecode}` : '')
const deptText = (dept, sd1) => [dept, sd1].filter(Boolean).join(' / ')
const stLocText = (st, name) => [st, name].filter(Boolean).join(' - ')

// One entry per change in the request: { type, current, change, temp }
const movementLines = (r) => {
  const out = []
  if (r.IsLocationChange)
    out.push({
      type: 'Location',
      // store code with the location name, e.g. "HU92 - BAREILLY (GURUDWARA)"
      current: stLocText(r.FromStCode, r.FromLocationName),
      change: stLocText(r.ToStCode, r.ToLocationName),
      // every location change shows its transfer type (Permanent / Temporary till <date>)
      temp: r.LocationTransferType === 'TEMPORARY' ? `Temporary till ${fmtDate(r.TempToDate)}` : 'Permanent',
    })
  if (r.IsDesignationChange) out.push({ type: 'Designation', current: r.FromDesignationName || '', change: r.ToDesignationName || '' })
  if (r.IsRMChange)
    out.push({ type: 'Reporting Manager', current: rmText(r.FromReportHeadName, r.FromReportHeadEcode), change: rmText(r.ToReportHeadName, r.ToReportHeadEcode) })
  if (r.IsDeptChange) {
    // Dept / Sub Dept 1; when those are the same (only Sub Dept 2/3 change) show the deeper levels too
    let current = deptText(r.FromDepartmentName, r.FromSubDepartment1Name)
    let change = deptText(r.ToDepartmentName, r.ToSubDepartment1Name)
    if (current === change) {
      current = [current, r.FromSubDepartment2Name, r.FromSubDepartment3Name].filter(Boolean).join(' / ')
      change = [change, r.ToSubDepartment2Name, r.ToSubDepartment3Name].filter(Boolean).join(' / ')
    }
    out.push({ type: 'Department', current, change })
  }
  return out.length ? out : [{ type: '', current: '', change: '' }]
}

// APPROVAL PENDING cell: the pending level's code + approver, or the final status when closed.
const approvalPending = (r) => {
  const steps = r.steps || []
  if (r.StatusId === 4) {
    const s = steps.find((x) => x.StatusId === 4)
    const code = approvalCode(s?.StepCode || r.CurrentStepCode, r)
    // HR department HOD step: any one of its (up to 3) HODs can approve
    const who = r.CurrentAltApproverNames
      ? `${r.CurrentAltApproverNames} (any one)`
      : s
        ? rmText(s.ApproverName, s.ApproverEcode)
        : approverText(r)
    return { text: code, who, color: 'gold' }
  }
  if (r.StatusId === 2) {
    const s = steps.find((x) => x.StatusId === 2)
    return { text: `Rejected${s ? ` by ${approvalCode(s.StepCode, r)}` : ''}`, who: s ? rmText(s.ActionByName, s.ActionBy) : '', color: 'red' }
  }
  if (r.StatusId === 6) return { text: 'Completed', who: r.AppliedOn ? `Applied ${fmtDate(r.AppliedOn)}` : '', color: 'green' }
  if (r.StatusId === 1) return { text: 'Approved', who: `Applies ${fmtDate(r.EffectiveDate)}`, color: 'green' }
  if (r.StatusId === 7) return { text: 'Cancelled', who: '', color: 'default' }
  return { text: REQUEST_STATUS[r.StatusId]?.label || String(r.StatusId ?? ''), who: '', color: 'default' }
}

// AGEING: pending -> days waiting at the current level (since the last approval, else since raised);
// closed -> total days from raised to closed.
const daysText = (d) => (d === '' ? '' : `${d} ${d === 1 ? 'Day' : 'Days'}`)
const ageingDays = (r) => {
  const acted = (r.steps || []).map((s) => s.ActionOn).filter(Boolean).sort()
  if (r.StatusId === 4) return dayjs().diff(dayjs(acted[acted.length - 1] || r.CreatedOn), 'day')
  const end = [acted[acted.length - 1], r.AppliedOn, r.UpdatedOn].filter(Boolean).sort().pop()
  return end ? Math.max(0, dayjs(end).diff(dayjs(r.CreatedOn), 'day')) : ''
}

// APPROVAL STAGES: one column per approval level, in the order the backend runs them.
// HRBP / APPLY exist only on old requests -> their columns appear only when such a request is listed.
const APPROVAL_STAGES = [
  { code: 'RELEASE', title: 'Current Reporting Manager (Release)' },
  { code: 'LOC_RELEASE', title: 'Transferring HOD / Cluster Manager' },
  { code: 'ACCEPT', title: 'New Reporting Manager (Acceptance)' },
  { code: 'LOC_RECEIVE', title: 'Receiving HOD / Cluster Manager' },
  { code: 'DESIG_HEAD', title: 'Reporting Manager / Zonal Manager (Designation)' },
  { code: 'HR_HEAD', title: 'HR Head (Budget Seat Check)' },
  { code: 'HRBP', title: 'HR Business Partner (Validation)', optional: true },
  { code: 'APPLY', title: 'HR (Apply to Employee Master)', optional: true },
]
const visibleStages = (requests) =>
  APPROVAL_STAGES.filter((st) => !st.optional || requests.some((r) => (r.steps || []).some((s) => s.StepCode === st.code && s.StatusId !== 9)))

// { status, color, role, who, when, remarks } for one stage of a request
const stageInfo = (r, code) => {
  const s = (r.steps || []).find((x) => x.StepCode === code)
  if (!s) return { status: 'Not Required', color: 'default', role: '', who: '', when: '', remarks: '' }
  // LOC / designation stages: say whether it is the HOD or the Cluster / Zonal Manager
  const role = ['LOC_RELEASE', 'LOC_RECEIVE', 'DESIG_HEAD'].includes(code) ? approvalCode(code, r) : ''
  const approver = rmText(s.ApproverName, s.ApproverEcode)
  // 9 = skipped: on a cancelled / rejected request it is a level that was never reached
  if (s.StatusId === 9) {
    if (r.StatusId === 7) return { status: 'Cancelled', color: 'default', role, who: approver, when: '', remarks: '' }
    if (r.StatusId === 2) return { status: 'Not Reached', color: 'default', role, who: approver, when: '', remarks: '' }
    return { status: 'Not Required', color: 'default', role: '', who: '', when: '', remarks: '' }
  }
  const actor = rmText(s.ActionByName, s.ActionBy) || approver
  switch (s.StatusId) {
    case 1:
      return { status: 'Approved', color: 'green', role, who: actor, when: s.ActionOn ? fmtDateTime(s.ActionOn) : '', remarks: s.Remarks || '' }
    case 2:
      return { status: 'Rejected', color: 'red', role, who: actor, when: s.ActionOn ? fmtDateTime(s.ActionOn) : '', remarks: s.Remarks || '' }
    case 4:
      return {
        status: 'Pending',
        color: 'gold',
        role,
        who: r.CurrentStepCode === code && r.CurrentAltApproverNames ? `${r.CurrentAltApproverNames} (any one)` : approver,
        when: '',
        remarks: '',
      }
    case 0:
      return { status: 'Waiting', color: 'blue', role, who: approver, when: '', remarks: '' }
    default:
      return { status: REQUEST_STATUS[s.StatusId]?.label || String(s.StatusId ?? ''), color: 'default', role, who: approver, when: '', remarks: '' }
  }
}
// one-line text of a stage (Excel cell)
const stageText = (r, code) => {
  const i = stageInfo(r, code)
  if (i.status === 'Not Required') return 'Not Required'
  return [
    i.status,
    i.role && `[${i.role}]`,
    i.who && `– ${i.who}`,
    i.when && `on ${i.when}`,
    i.remarks && `Remarks: ${i.remarks}`,
  ]
    .filter(Boolean)
    .join(' ')
}

// Flatten requests -> table rows (one per change), first row of each request carries the span.
const flattenMovements = (requests) =>
  requests.flatMap((r) => {
    const lines = movementLines(r)
    return lines.map((m, i) => ({ key: `${r.Id}-${i}`, req: r, m, first: i === 0, span: lines.length }))
  })

// Excel sheet in the same layout (two header rows, merged group headers and per-request cells).
const movementStatusSheet = (requests) => {
  const stages = visibleStages(requests)
  // columns: 0 Request | 1-7 Employee Status | 8-15 Movement Status (incl. BGT seat) | 16+ Approval Stages
  const head1 = ['', 'Employee Status', '', '', '', '', '', '', 'Movement Status', '', '', '', '', '', '', '', 'Approval Stages', ...stages.slice(1).map(() => '')]
  const head2 = [
    'Request Number', 'Employee Code', 'Employee Name', 'Current Store Code', 'Current Location', 'Department', 'Sub Department', 'Designation',
    'Movement Type', 'Current', 'Changed To', 'Approval Pending With', 'Approver Name', 'Ageing (No. of Days)', 'BGT Seat', 'BGT Seat Remarks',
    ...stages.map((st) => st.title),
  ]
  const aoa = [head1, head2]
  const merges = [
    { s: { r: 0, c: 1 }, e: { r: 0, c: 7 } },
    { s: { r: 0, c: 8 }, e: { r: 0, c: 15 } },
  ]
  if (stages.length > 1) merges.push({ s: { r: 0, c: 16 }, e: { r: 0, c: 15 + stages.length } })
  const stageCols = stages.map((_, k) => 16 + k)
  requests.forEach((r) => {
    const lines = movementLines(r)
    const ap = approvalPending(r)
    const start = aoa.length
    lines.forEach((m, i) =>
      aoa.push([
        i === 0 ? r.RequestNo : '',
        i === 0 ? r.Ecode : '',
        i === 0 ? r.EmployeeName : '',
        i === 0 ? curStCode(r) : '',
        i === 0 ? curLocationName(r) : '',
        i === 0 ? r.FromDepartmentName || '' : '',
        i === 0 ? r.FromSubDepartment1Name || '' : '',
        i === 0 ? r.FromDesignationName || '' : '',
        m.type + (m.temp ? ` (${m.temp})` : ''),
        m.current,
        m.change,
        i === 0 ? ap.text : '',
        i === 0 ? ap.who : '',
        i === 0 ? daysText(ageingDays(r)) : '',
        i === 0 ? seatAllotText(r) : '',
        i === 0 ? r.SeatAllotRemarks || '' : '',
        ...stages.map((st) => (i === 0 ? stageText(r, st.code) : '')),
      ]),
    )
    if (lines.length > 1)
      [0, 1, 2, 3, 4, 5, 6, 7, 11, 12, 13, 14, 15, ...stageCols].forEach((c) => merges.push({ s: { r: start, c }, e: { r: start + lines.length - 1, c } }))
  })
  const ws = XLSX.utils.aoa_to_sheet(aoa)
  ws['!merges'] = merges
  ws['!cols'] = head2.map((h, c) => ({ wch: Math.min(45, Math.max(h.length, ...aoa.slice(2).map((row) => String(row[c] ?? '').length)) + 2) }))
  return ws
}

// Column filters: the values each column shows for a request (array -> one per change row).
// A request passes a column filter when ANY of its values is selected.
const COLUMN_VALUES = {
  req: (r) => [r.RequestNo],
  ecode: (r) => [r.Ecode],
  name: (r) => [r.EmployeeName],
  curst: (r) => [r.CurrentStCode],
  curloc: (r) => [r.CurrentLocationName],
  seat: (r) => [seatAllotText(r)],
  dept: (r) => [r.FromDepartmentName],
  sd1: (r) => [r.FromSubDepartment1Name],
  desg: (r) => [r.FromDesignationName],
  type: (r) =>
    movementLines(r).map((m) => m.type + (m.temp ? (m.temp.startsWith('Temporary') ? ' (Temporary)' : ' (Permanent)') : '')),
  cur: (r) => movementLines(r).map((m) => m.current),
  chg: (r) => movementLines(r).map((m) => m.change),
  appr: (r) => {
    const ap = approvalPending(r)
    return [ap.text, ap.who]
  },
  age: (r) => [daysText(ageingDays(r))],
  action: (r) => [r.canAct ? 'Can approve / reject' : 'View only'],
}
// stage columns: filter by status (Approved / Pending / ...) or by the person
APPROVAL_STAGES.forEach((st) => {
  COLUMN_VALUES[`stage_${st.code}`] = (r) => {
    const i = stageInfo(r, st.code)
    return [i.status, i.who]
  }
})
const BLANK = '(Blank)'
const colValues = (key, r) => {
  const vals = (COLUMN_VALUES[key]?.(r) || []).map((v) => (v === null || v === undefined || String(v).trim() === '' ? BLANK : String(v).trim()))
  return vals.length ? vals : [BLANK]
}
// "N Days" sorts numerically, everything else alphabetically
const optionSort = (a, b) => {
  const na = parseInt(a, 10)
  const nb = parseInt(b, 10)
  if (!Number.isNaN(na) && !Number.isNaN(nb) && /Days?$/.test(a) && /Days?$/.test(b)) return na - nb
  if (a === BLANK) return 1
  if (b === BLANK) return -1
  return a.localeCompare(b)
}

const MovementTable = ({ scope, refreshKey, onCount, onOpen, onAct, showStatusFilter, onForbidden, emptyText }) => {
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(false)
  const [status, setStatus] = useState()
  const [search, setSearch] = useState('')
  const [colFilters, setColFilters] = useState({}) // { columnKey: [selected values] }
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(100)
  const isMobile = useIsMobile()
  const tableCommonProps = useTableCommonProps()

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await getEmployeeMovementList(scope, status)
      const list = res?.data || []
      setRows(list)
      onCount?.(list.length)
    } catch (e) {
      if (e?.response?.status === 403) onForbidden?.()
      else message.error(apiError(e, 'Could not load requests.'))
      setRows([])
      onCount?.(0)
    } finally {
      setLoading(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, status])

  useEffect(() => {
    load()
  }, [load, refreshKey])

  // options for each column's filter, from the loaded list
  const filterOptions = useMemo(() => {
    const out = {}
    Object.keys(COLUMN_VALUES).forEach((key) => {
      const set = new Set()
      rows.forEach((r) => colValues(key, r).forEach((v) => set.add(v)))
      out[key] = [...set].sort(optionSort).map((v) => ({ text: v, value: v }))
    })
    return out
  }, [rows])

  const activeColFilters = Object.entries(colFilters).filter(([, v]) => Array.isArray(v) && v.length)

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    const byColumns = activeColFilters.length
      ? rows.filter((r) => activeColFilters.every(([key, sel]) => colValues(key, r).some((v) => sel.includes(v))))
      : rows
    if (!q) return byColumns
    return byColumns.filter((r) =>
      [
        r.RequestNo,
        r.Ecode,
        r.EmployeeName,
        r.CurrentStCode,
        r.CurrentLocationName,
        seatAllotText(r),
        r.FromStCode,
        r.ToStCode,
        r.FromDepartmentName,
        r.FromSubDepartment1Name,
        r.FromDesignationName,
        r.ToDesignationName,
        r.FromReportHeadEcode,
        r.ToReportHeadEcode,
        approvalPending(r).text,
      ].some((x) => (x || '').toLowerCase().includes(q)),
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, search, colFilters])

  useEffect(() => setPage(1), [search, rows, colFilters])
  // a different status / scope list -> clear filters whose values may no longer exist
  useEffect(() => setColFilters({}), [scope, status])

  const counts = useMemo(
    () => [
      { name: 'Total Rows', count: filtered.length },
      { name: 'Pending', count: filtered.filter((r) => r.StatusId === 4).length },
      { name: 'Approved', count: filtered.filter((r) => r.StatusId === 1 || r.StatusId === 6).length },
      { name: 'Rejected', count: filtered.filter((r) => r.StatusId === 2).length },
    ],
    [filtered],
  )

  // paginate by REQUEST so a request's change rows never split across pages
  const tableRows = useMemo(() => flattenMovements(filtered.slice((page - 1) * pageSize, page * pageSize)), [filtered, page, pageSize])

  const exportExcel = () => {
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, movementStatusSheet(filtered), 'Movement Status')
    XLSX.writeFile(wb, `Employee_Movement_${scope}_${dayjs().format('YYYYMMDD_HHmm')}.xlsx`)
  }

  const merged = (row) => ({ rowSpan: row.first ? row.span : 0 })
  const stagesShown = useMemo(() => visibleStages(rows), [rows])
  // every column: Excel-like filter (searchable checkbox list of its values).
  // Filtering is done on the request list above (no onFilter), so merged rows stay together.
  const sub = (col) => ({
    ...col,
    filters: filterOptions[col.key] || [],
    filterSearch: true,
    filterMultiple: true,
    filteredValue: colFilters[col.key]?.length ? colFilters[col.key] : null,
  })

  const fixedLeft = isMobile ? false : 'left'
  const columns = [
    sub({
      title: 'Request Number',
      key: 'req',
      width: 150,
      fixed: fixedLeft,
      onCell: merged,
      render: (_, { req }) => (
        <Button type="link" style={{ padding: 0 }} onClick={() => onOpen(req.Id)}>
          {req.RequestNo}
        </Button>
      ),
    }),
    sub({ title: 'E Code', key: 'ecode', width: 110, fixed: fixedLeft, onCell: merged, render: (_, { req }) => req.Ecode }),
    sub({ title: 'Name', key: 'name', width: 170, onCell: merged, render: (_, { req }) => shortText(req.EmployeeName, 22) }),
    sub({ title: 'Current Store Code', key: 'curst', width: 130, onCell: merged, render: (_, { req }) => req.CurrentStCode || '-' }),
    sub({ title: 'Current Location', key: 'curloc', width: 180, onCell: merged, render: (_, { req }) => shortText(req.CurrentLocationName, 24) || '-' }),
    sub({ title: 'Department', key: 'dept', width: 150, onCell: merged, render: (_, { req }) => shortText(req.FromDepartmentName, 18) }),
    sub({ title: 'Sub Department', key: 'sd1', width: 150, onCell: merged, render: (_, { req }) => shortText(req.FromSubDepartment1Name, 18) }),
    sub({ title: 'Designation', key: 'desg', width: 130, onCell: merged, render: (_, { req }) => shortText(req.FromDesignationName, 16) }),
    sub({
      title: 'Movement Type',
      key: 'type',
      width: 150,
      render: (_, { m }) => (
        <div>
          {m.type}
          {m.temp && (
            <div>
              <Tag color={m.temp.startsWith('Temporary') ? 'orange' : 'blue'} style={{ marginTop: 2 }}>
                {m.temp.startsWith('Temporary') ? 'Temporary' : 'Permanent'}
              </Tag>
            </div>
          )}
        </div>
      ),
    }),
    sub({
      title: 'Current',
      key: 'cur',
      width: 240,
      render: (_, { m }) => shortText(m.current, 34) || '-',
    }),
    sub({
      title: 'Changed To',
      key: 'chg',
      width: 250,
      render: (_, { m }) => (
        <div>
          {shortText(m.change, 34) || '-'}
          {m.temp && (
            <div>
              <Tag color={m.temp.startsWith('Temporary') ? 'orange' : 'blue'} style={{ marginTop: 2 }}>
                {m.temp}
              </Tag>
            </div>
          )}
        </div>
      ),
    }),
    sub({
      title: 'Status / Pending With',
      key: 'appr',
      width: 240,
      onCell: merged,
      render: (_, { req }) => {
        const ap = approvalPending(req)
        return (
          <div>
            <Tag color={ap.color}>{ap.text}</Tag>
            {ap.who && <div style={{ fontSize: 12, color: '#999', marginTop: 2 }}>{ap.who}</div>}
          </div>
        )
      },
    }),
    sub({
      title: 'BGT Seat',
      key: 'seat',
      width: 170,
      onCell: merged,
      render: (_, { req }) => <SeatAllotCell row={req} />,
    }),
    sub({
      title: 'Ageing (No. of Days)',
      key: 'age',
      width: 130,
      align: 'center',
      onCell: merged,
      render: (_, { req }) => {
        const d = ageingDays(req)
        return d === '' ? (
          ''
        ) : (
          <Tooltip title={req.StatusId === 4 ? 'Days waiting at the current approval level' : 'Total days from raised to closed'}>
            <span style={{ color: req.StatusId === 4 && d >= 3 ? '#ff4d4f' : undefined }}>{daysText(d)}</span>
          </Tooltip>
        )
      },
    }),
    ...stagesShown.map((st) =>
      sub({
        title: st.title,
        key: `stage_${st.code}`,
        width: 210,
        onCell: merged,
        render: (_, { req }) => {
          const i = stageInfo(req, st.code)
          if (i.status === 'Not Required') return <span style={{ color: '#999' }}>Not Required</span>
          return (
            <div style={{ lineHeight: 1.35 }}>
              <Tag color={i.color}>{i.status}</Tag>
              {i.role && <div style={{ fontSize: 12, color: '#999', marginTop: 2 }}>{i.role}</div>}
              {i.who && <div style={{ fontSize: 12, marginTop: 2 }}>{shortText(i.who, 30)}</div>}
              {i.when && <div style={{ fontSize: 12, color: '#999' }}>{i.when}</div>}
              {i.remarks && (
                <Tooltip title={i.remarks}>
                  <div style={{ fontSize: 12, color: '#999' }}>Remarks: {shortText(i.remarks, 24)}</div>
                </Tooltip>
              )}
            </div>
          )
        },
      }),
    ),
    sub({
      title: 'Action',
      key: 'action',
      width: 110,
      fixed: isMobile ? false : 'right',
      onCell: merged,
      // same icon actions as the Geofence / Regularize request tables
      render: (_, { req }) => (
        <Space size="middle">
          <Tooltip placement="top" title="View">
            <EyeOutlined style={{ fontSize: 18 }} onClick={() => onOpen(req.Id)} />
          </Tooltip>
          {req.canAct && (
            <Tooltip placement="top" title={req.CurrentStepCode === 'APPLY' ? 'Apply / Reject' : 'Approve / Reject'}>
              <StepForwardOutlined style={{ fontSize: 18 }} onClick={() => onAct(req)} />
            </Tooltip>
          )}
        </Space>
      ),
    }),
  ]

  return (
    <>
      <TableToolbar items={counts} handleSearch={(e) => setSearch(e.target.value)}>
        {showStatusFilter && (
          <Select
            allowClear
            placeholder="All statuses"
            style={{ width: isMobile ? '100%' : 220 }}
            value={status}
            onChange={setStatus}
            options={Object.entries(REQUEST_STATUS).map(([k, v]) => ({ value: Number(k), label: v.label }))}
          />
        )}
        {scope === 'all' && (
          <Tooltip title="Approved requests are applied to the Employee Master automatically every night on their effective date. This runs it now.">
            <Button
              block={isMobile}
              onClick={async () => {
                try {
                  const res = await applyDueEmployeeMovements()
                  message.success(res?.message || 'Done.')
                  load()
                } catch (e) {
                  message.error(apiError(e, 'Could not apply.'))
                }
              }}
            >
              Apply due now
            </Button>
          </Tooltip>
        )}
        {activeColFilters.length > 0 && (
          <Button block={isMobile} onClick={() => setColFilters({})}>
            Clear filters ({activeColFilters.length})
          </Button>
        )}
        <Tooltip title="Refresh">
          <Button icon={<ReloadOutlined />} onClick={load} />
        </Tooltip>
        <Tooltip title="Export Excel (exports the filtered requests)">
          <Button icon={<DownloadOutlined />} onClick={exportExcel} disabled={!filtered.length} />
        </Tooltip>
      </TableToolbar>
      {loading ? (
        <Skeleton active paragraph={{ rows: 10 }} />
      ) : (
        <>
          <Table
            rowKey="key"
            columns={columns}
            dataSource={tableRows}
            pagination={false}
            onChange={(_p, filters) => setColFilters(filters || {})}
            {...tableCommonProps}
            locale={{ emptyText: <Empty description={emptyText || 'No data available'} /> }}
          />
          {filtered.length > 0 && (
            <div style={{ display: 'flex', justifyContent: 'flex-end', margin: '16px 0' }}>
              <Pagination
                current={page}
                pageSize={pageSize}
                total={filtered.length}
                showSizeChanger
                pageSizeOptions={['10', '20', '50', '100']}
                responsive
                onChange={(p, s) => {
                  setPage(s !== pageSize ? 1 : p)
                  setPageSize(s)
                }}
              />
            </div>
          )}
        </>
      )}
    </>
  )
}

// Applied temporary transfer: still running, or over (the employee is back at the home store
// automatically -- login / geofence only use a posting until its end date).
const TempPostingTag = ({ row }) => {
  if (!row?.IsLocationChange || row.LocationTransferType !== 'TEMPORARY' || row.StatusId !== 6 || !row.TempToDate) return null
  const end = dayjs(row.TempToDate).endOf('day')
  return dayjs().isAfter(end) ? (
    <Tag color="default">
      Ended {fmtDate(row.TempToDate)} · back at {locLabel(row.FromLocationName, row.FromStCode)}
    </Tag>
  ) : (
    <Tag color="processing">
      Posted at {locLabel(row.ToLocationName, row.ToStCode)} till {fmtDate(row.TempToDate)}
    </Tag>
  )
}

// ======================================================================= history tab
// Every movement of one employee (any status, newest first) with its approval trail.
const MovementHistory = ({ onOpen, selfEcode }) => {
  const [ecode, setEcode] = useState()
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(false)

  const load = async (code) => {
    setData(null)
    if (!code) return
    setLoading(true)
    try {
      const res = await getEmployeeMovementHistory(code)
      setData(res?.data || null)
    } catch (e) {
      message.error(apiError(e, 'Could not load the history.'))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (selfEcode) load(selfEcode)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selfEcode])

  const emp = data?.employee
  const requests = data?.requests || []
  return (
    <>
      <Row gutter={16} style={{ marginBottom: 12 }}>
        <Col xs={24} md={12}>
          {!selfEcode && (
            <EmployeePicker
              value={ecode}
              onChange={setEcode}
              onPicked={load}
              placeholder="Search the employee (E-code or name) to see their movement history"
            />
          )}
        </Col>
      </Row>
      <Spin spinning={loading}>
        {emp && (
          <Descriptions size="small" bordered column={{ xs: 1, sm: 2, md: 3 }} style={{ marginBottom: 16 }} title="Current details">
            <Descriptions.Item label="Employee">
              {emp.Ecode} - {emp.FullName}
            </Descriptions.Item>
            <Descriptions.Item label="Location">{locLabel(emp.LocationName, emp.STCode)}</Descriptions.Item>
            <Descriptions.Item label="Department">{emp.DepartmentName || '-'}</Descriptions.Item>
            <Descriptions.Item label="Designation">{emp.DesignationName || '-'}</Descriptions.Item>
            <Descriptions.Item label="Reporting Manager">
              {emp.ReportHeadEcode ? `${emp.ReportHeadName || ''} (${emp.ReportHeadEcode})` : '-'}
            </Descriptions.Item>
            <Descriptions.Item label="Movements">{requests.length}</Descriptions.Item>
          </Descriptions>
        )}
        {emp && !requests.length && <Empty description="No movement requests for this employee" />}
        {requests.length > 0 && (
          <Timeline
            items={requests.map((r) => ({
              color: REQUEST_STATUS[r.StatusId]?.color === 'gold' ? 'orange' : REQUEST_STATUS[r.StatusId]?.color || 'gray',
              children: (
                <Card size="small" style={{ marginBottom: 4 }}>
                  <Space wrap style={{ marginBottom: 6 }}>
                    <Button type="link" style={{ padding: 0 }} onClick={() => onOpen(r.Id)}>
                      {r.RequestNo}
                    </Button>
                    {statusTag(REQUEST_STATUS, r.StatusId)}
                    <Text>Effective {fmtDate(r.EffectiveDate)}</Text>
                    {r.AppliedOn && <Text type="success">Applied {fmtDateTime(r.AppliedOn)}</Text>}
                    <TempPostingTag row={r} />
                    {r.StatusId === 1 && <Tag color="blue">Applies to Employee Master on {fmtDate(r.EffectiveDate)}</Tag>}
                  </Space>
                  <div style={{ marginBottom: 6 }}>
                    <ChangeSummary row={r} />
                  </div>
                  <Text type="secondary">
                    Reason: {r.Reason} · Raised by {r.CreatedByName ? `${r.CreatedByName} (${r.CreatedByEcode})` : r.CreatedBy} on {fmtDateTime(r.CreatedOn)}
                  </Text>
                  <details style={{ marginTop: 8 }}>
                    <summary style={{ cursor: 'pointer' }}>Approval trail</summary>
                    <div style={{ marginTop: 12 }}>
                      <StepTrail steps={r.steps} />
                    </div>
                  </details>
                </Card>
              ),
            }))}
          />
        )}
      </Spin>
    </>
  )
}

// ======================================================================= department HOD master
// Head Office approvals (releasing / receiving location) go to the department's HOD.
const DepartmentHodTab = () => {
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(false)
  const [picked, setPicked] = useState({})
  const [saving, setSaving] = useState(null)
  const [search, setSearch] = useState('')
  const tableCommonProps = useTableCommonProps()

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await getDepartmentHods()
      setRows(res?.data || [])
    } catch (e) {
      message.error(apiError(e, 'Could not load departments.'))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  // key per department + HOD slot (the HR department has HOD 1 / 2 / 3)
  const save = async (deptId, ecode, slot = 1) => {
    const key = `${deptId}-${slot}`
    setSaving(key)
    try {
      const res = await setDepartmentHod(deptId, ecode || '', slot)
      message.success(res?.message || 'Saved.')
      setPicked((p) => ({ ...p, [key]: undefined }))
      load()
    } catch (e) {
      message.error(apiError(e, 'Could not save.'))
    } finally {
      setSaving(null)
    }
  }

  // HOD slots shown for a department: 1 for every department, 1-3 for the HR department
  const slotsOf = (r) =>
    (r.allowsMultipleHods ? [1, 2, 3] : [1]).map((slot) =>
      slot === 1
        ? { slot, ecode: r.HODEcode, name: r.HODName, active: r.HODActive }
        : { slot, ecode: r[`HOD${slot}Ecode`], name: r[`HOD${slot}Name`], active: r[`HOD${slot}Active`] },
    )

  const q = search.trim().toLowerCase()
  const data = q
    ? rows.filter((r) =>
        [r.DepartmentName, r.HODEcode, r.HODName, r.HOD2Ecode, r.HOD2Name, r.HOD3Ecode, r.HOD3Name].some((x) => (x || '').toLowerCase().includes(q)),
      )
    : rows

  return (
    <>
      <Alert
        style={{ marginBottom: 12 }}
        showIcon
        type="info"
        message="Head Office (RH01 / RH02) location movements are released and received by the department's HOD. Store movements use the Cluster Manager from the store's reporting chain. The HR department can have up to 3 HODs -- any one of them can approve."
      />
      <TableToolbar
        items={[
          { name: 'Departments', count: rows.length },
          { name: 'With HOD', count: rows.filter((r) => r.HODEcode).length },
        ]}
        searchPlaceholder="Search department / HOD"
        handleSearch={(e) => setSearch(e.target.value)}
      >
        <Tooltip title="Refresh">
          <Button icon={<ReloadOutlined />} onClick={load} />
        </Tooltip>
      </TableToolbar>
      <Table
        rowKey="DepartmentId"
        {...tableCommonProps}
        loading={loading}
        dataSource={data}
        locale={{ emptyText: <Empty description="No data available" /> }}
        pagination={{
          position: ['bottomRight'],
          defaultPageSize: 100,
          showSizeChanger: true,
          pageSizeOptions: ['10', '20', '50', '100'],
          responsive: true,
        }}
        columns={[
          {
            title: 'Department',
            dataIndex: 'DepartmentName',
            sorter: (a, b) => (a.DepartmentName || '').localeCompare(b.DepartmentName || ''),
            filters: [...new Set(rows.map((r) => r.DepartmentName || ''))].sort().map((v) => ({ text: v || '(Blank)', value: v })),
            filterSearch: true,
            onFilter: (v, r) => (r.DepartmentName || '') === v,
          },
          {
            title: 'Current HOD',
            key: 'hod',
            filters: [
              { text: 'HOD set', value: '__set' },
              { text: 'HOD not set', value: '__none' },
              { text: 'HOD inactive', value: '__inactive' },
              ...[
                ...new Set(
                  rows.flatMap((r) => slotsOf(r).filter((h) => h.ecode).map((h) => `${h.name} (${h.ecode})`)),
                ),
              ]
                .sort()
                .map((v) => ({ text: v, value: v })),
            ],
            filterSearch: true,
            onFilter: (v, r) => {
              const hods = slotsOf(r)
              if (v === '__set') return hods.some((h) => h.ecode)
              if (v === '__none') return !hods.some((h) => h.ecode)
              if (v === '__inactive') return hods.some((h) => h.ecode && h.active === false)
              return hods.some((h) => h.ecode && `${h.name} (${h.ecode})` === v)
            },
            render: (_, r) => (
              <Space direction="vertical" size={6}>
                {slotsOf(r).map((h) => (
                  <div key={h.slot} style={{ minHeight: 24, display: 'flex', alignItems: 'center', gap: 6 }}>
                    {r.allowsMultipleHods && <Tag color="blue">HOD {h.slot}</Tag>}
                    {h.ecode ? (
                      <span>
                        {h.name} ({h.ecode}) {h.active === false && <Tag color="red">inactive</Tag>}
                      </span>
                    ) : (
                      <Tag>not set</Tag>
                    )}
                  </div>
                ))}
              </Space>
            ),
          },
          {
            title: 'Set / change HOD',
            key: 'set',
            width: 460,
            render: (_, r) => (
              <Space direction="vertical" size={6}>
                {slotsOf(r).map((h) => {
                  const key = `${r.DepartmentId}-${h.slot}`
                  return (
                    <Space key={h.slot}>
                      <div style={{ width: 280 }}>
                        <EmployeePicker
                          value={picked[key]}
                          onChange={(v) => setPicked((p) => ({ ...p, [key]: v }))}
                          placeholder={r.allowsMultipleHods ? `Search employee for HOD ${h.slot}` : 'Search employee'}
                        />
                      </div>
                      <Button type="primary" size="small" disabled={!picked[key]} loading={saving === key} onClick={() => save(r.DepartmentId, picked[key], h.slot)}>
                        Save
                      </Button>
                      {h.ecode && (
                        <Button size="small" danger onClick={() => save(r.DepartmentId, '', h.slot)}>
                          Clear
                        </Button>
                      )}
                    </Space>
                  )
                })}
              </Space>
            ),
          },
        ]}
      />
    </>
  )
}

// ======================================================================= report tab
// Date-range Excel download: every request raised (or effective) in the range + its approval trail.
// IT Superadmin, or a role given "Movement Report" in the RBAC panel.

// Report approvals by approver ROLE (how the backend picks approvers): releasing / receiving location
// goes to the store's Cluster Manager, or the department HOD when the store is Head Office (STCode
// RH*); a designation change goes to the store's Zonal Manager, or the RM for Head Office.
const ROLE_COLS = ['Manager Level', 'New Manager Level', 'Cluster Manager Level', 'HOD Level', 'Zonal Manager Level', 'HR Level']
const isHo = (st) => (st || '').toUpperCase().startsWith('RH')
const roleOf = (s, r) => {
  switch (s.StepCode) {
    case 'RELEASE':
      return ['Manager Level', '']
    case 'ACCEPT':
      return ['New Manager Level', '']
    case 'LOC_RELEASE':
      return [isHo(r.FromStCode) ? 'HOD Level' : 'Cluster Manager Level', `Releasing ${r.FromStCode || ''}: `]
    case 'LOC_RECEIVE':
      return [isHo(r.ToStCode) ? 'HOD Level' : 'Cluster Manager Level', `Receiving ${r.ToStCode || ''}: `]
    case 'DESIG_HEAD':
      return [isHo(r.FromStCode) ? 'Manager Level' : 'Zonal Manager Level', 'Designation: ']
    case 'HR_HEAD':
      return ['HR Level', '']
    default:
      return [s.StepName, '']
  }
}
const roleLabel = (s, r) => {
  const [col, prefix] = roleOf(s, r)
  return prefix ? `${col} (${prefix.replace(/:\s*$/, '')})` : col
}
const roleStepText = (s) => {
  const acted = personLabel(s.ActionByName, s.ActionBy) || personLabel(s.ApproverName, s.ApproverEcode)
  const who = personLabel(s.ApproverName, s.ApproverEcode)
  if (s.StatusId === 1) return `Approved – ${acted} on ${fmtDateTime(s.ActionOn)}`
  if (s.StatusId === 2) return `Rejected – ${acted} on ${fmtDateTime(s.ActionOn)}${s.Remarks ? ` (${s.Remarks})` : ''}`
  if (s.StatusId === 4) return `Pending – ${who}`
  if (s.StatusId === 0) return `Waiting (earlier level first) – ${who}`
  return '' // skipped = this movement did not have that level
}
const yesNo = (v) => (v ? 'Yes' : 'No')
const personLabel = (name, ecode) => (ecode ? `${name || ''} (${ecode})` : '')
const sheetWithWidths = (rows) => {
  const ws = XLSX.utils.json_to_sheet(rows)
  const keys = Object.keys(rows[0] || {})
  ws['!cols'] = keys.map((k) => ({
    wch: Math.min(60, Math.max(k.length, ...rows.map((r) => String(r[k] ?? '').length)) + 2),
  }))
  return ws
}

const MovementReport = () => {
  const [range, setRange] = useState([dayjs().startOf('month'), dayjs()])
  const [dateType, setDateType] = useState('raised')
  const [loading, setLoading] = useState(false)

  const download = async () => {
    if (!range?.[0] || !range?.[1]) return message.warning('Select the date range.')
    setLoading(true)
    try {
      const from = range[0].format('YYYY-MM-DD')
      const to = range[1].format('YYYY-MM-DD')
      const res = await getEmployeeMovementReport(from, to, dateType)
      const requests = res?.data?.requests || []
      const steps = res?.data?.steps || []
      const hierarchy = res?.data?.hierarchy || []
      if (!requests.length) return message.info('No movement requests in this range.')

      const stepsByReq = {}
      steps.forEach((s) => (stepsByReq[s.RequestId] ||= []).push(s))
      const chainByEmp = {}
      hierarchy.forEach((h) => (chainByEmp[h.EmployeeId] ||= []).push(h))
      // as many hierarchy columns as the deepest chain in this download (up to the top)
      const hierarchyLevels = Math.max(1, ...hierarchy.map((h) => h.Lvl))
      const now = dayjs()

      const reqSheet = requests.map((r) => {
        const rs = stepsByReq[r.Id] || []
        const chain = chainByEmp[r.EmployeeId] || []
        const lastAction = rs.map((s) => s.ActionOn).filter(Boolean).sort().pop()
        const pend = rs.find((s) => s.StatusId === 4)
        const row = {
          'Request No': r.RequestNo,
          Status: REQUEST_STATUS[r.StatusId]?.label || r.StatusId,
          'Pending With': pend ? `${roleLabel(pend, r)} – ${personLabel(pend.ApproverName, pend.ApproverEcode)}` : '',
          'Pending Since (days)': r.StatusId === 4 ? now.diff(dayjs(lastAction || r.AppliedOn || r.CreatedOn), 'day') : '',
          'Approved By': rs
            .filter((s) => s.StatusId === 1)
            .map((s) => `${roleLabel(s, r)} – ${personLabel(s.ActionByName, s.ActionBy)} on ${fmtDateTime(s.ActionOn)}`)
            .join('\n'),
        }
        // one column per role level, filled only when this movement had that level
        ROLE_COLS.forEach((c) => (row[c] = ''))
        rs.forEach((s) => {
          const txt = roleStepText(s)
          if (!txt) return
          const [col, prefix] = roleOf(s, r)
          row[col] = (row[col] ? `${row[col]}\n` : '') + prefix + txt
        })
        Object.assign(row, {
          // employee (current master)
          'E-code': r.Ecode,
          Employee: r.EmployeeName,
          Gender: r.CurGender || '',
          DOB: r.CurDob ? fmtDate(r.CurDob) : '',
          DOJ: r.CurDoj ? fmtDate(r.CurDoj) : '',
          Mobile: r.CurMobile || '',
          Email: r.CurEmail || '',
          'Employee Status': r.CurIsActive ? 'Active' : `Inactive${r.CurDateOfLeft ? ` (left ${fmtDate(r.CurDateOfLeft)})` : ''}`,
          Company: r.CurCompany || '',
          'Current Store Code': r.CurStCode || '',
          'Current Location': r.CurLocationName || '',
          'Current State': r.CurState || '',
          'Current Region': r.CurRegion || '',
          'Current Zone': r.CurZone || '',
          'Current Department': r.CurDepartmentName || '',
          'Current Sub Dept 1': r.CurSubDepartment1Name || '',
          'Current Designation': r.CurDesignationName || '',
          'Current Reporting Manager': personLabel(r.CurReportHeadName, r.CurReportHeadEcode),
          'Current RM Designation': r.CurReportHeadDesignation || '',
        })
        // hierarchy: level 1 = reporting manager, 2 = RM's RM, ...
        for (let i = 1; i <= hierarchyLevels; i++) {
          const h = chain.find((x) => x.Lvl === i)
          row[i === 1 ? 'Hierarchy L1 (RM)' : `Hierarchy L${i}`] = h
            ? `${personLabel(h.FullName, h.Ecode)}${h.DesignationName ? ` – ${h.DesignationName}` : ''}${h.IsActive ? '' : ' [INACTIVE]'}`
            : ''
        }
        Object.assign(row, {
          // movement
          'Location Change': yesNo(r.IsLocationChange),
          // Permanent / Temporary applies to the LOCATION change only (blank when there is none)
          'Location Transfer Type': r.IsLocationChange ? (r.LocationTransferType === 'TEMPORARY' ? 'Temporary' : 'Permanent') : '',
          'Temporary Till': r.IsLocationChange && r.LocationTransferType === 'TEMPORARY' && r.TempToDate ? fmtDate(r.TempToDate) : '',
          'Department Change': yesNo(r.IsDeptChange),
          'Reporting Manager Change': yesNo(r.IsRMChange),
          'Designation Change': yesNo(r.IsDesignationChange),
          'Changes Requested': changeLines(r)
            .map(([k]) => (k === 'Location' && r.IsLocationChange ? `Location (${r.LocationTransferType === 'TEMPORARY' ? 'Temporary' : 'Permanent'})` : k))
            .join(', '),
          'From Location': locLabel(r.FromLocationName, r.FromStCode),
          'To Location': r.IsLocationChange ? locLabel(r.ToLocationName, r.ToStCode) : '',
          'From Department': r.FromDepartmentName || '',
          'From Sub Dept 1': r.FromSubDepartment1Name || '',
          'To Department': r.IsDeptChange ? r.ToDepartmentName || '' : '',
          'To Sub Dept 1': r.IsDeptChange ? r.ToSubDepartment1Name || '' : '',
          'From RM': personLabel(r.FromReportHeadName, r.FromReportHeadEcode),
          'To RM': r.IsRMChange ? personLabel(r.ToReportHeadName, r.ToReportHeadEcode) : '',
          'From Designation': r.FromDesignationName || '',
          'To Designation': r.IsDesignationChange ? r.ToDesignationName || '' : '',
          'Effective Date': fmtDate(r.EffectiveDate),
          Reason: r.Reason || '',
          'Proposed CTC': r.ProposedCTC ?? '',
          Remarks: r.Remarks || '',
          'Raised By': r.CreatedByName ? personLabel(r.CreatedByName, r.CreatedByEcode) : r.CreatedBy,
          'Raised On': fmtDateTime(r.CreatedOn),
          'Applied to Master On': fmtDateTime(r.AppliedOn),
          'BGT Seat': seatAllotText(r),
          'BGT Seat Remarks': r.SeatAllotRemarks || '',
        })
        return row
      })
      const hierarchySheet = requests.flatMap((r) =>
        (chainByEmp[r.EmployeeId] || []).map((h) => ({
          'Request No': r.RequestNo,
          'E-code': r.Ecode,
          Employee: r.EmployeeName,
          Level: h.Lvl === 1 ? 'L1 (Reporting Manager)' : `L${h.Lvl}`,
          'Manager E-code': h.Ecode,
          'Manager Name': h.FullName || '',
          'Manager Designation': h.DesignationName || '',
          'Manager Department': h.DepartmentName || '',
          'Manager Location': locLabel(h.LocationName, h.STCode),
          'Manager Status': h.IsActive ? 'Active' : 'Inactive',
        })),
      )

      const wb = XLSX.utils.book_new()
      requests.forEach((r) => (r.steps = stepsByReq[r.Id] || []))
      XLSX.utils.book_append_sheet(wb, movementStatusSheet(requests), 'Movement Status')
      XLSX.utils.book_append_sheet(wb, sheetWithWidths(reqSheet), 'Movement Report')
      if (hierarchySheet.length) XLSX.utils.book_append_sheet(wb, sheetWithWidths(hierarchySheet), 'Hierarchy')
      XLSX.writeFile(wb, `Employee_Movement_Report_${from}_to_${to}.xlsx`)
      message.success(`${requests.length} request(s) downloaded.`)
    } catch (e) {
      message.error(apiError(e, 'Could not download the report.'))
    } finally {
      setLoading(false)
    }
  }

  return (
    <Space wrap align="end">
      <div>
        <div>
          <Text type="secondary">Date of</Text>
        </div>
        <Select
          value={dateType}
          onChange={setDateType}
          style={{ width: 170 }}
          options={[
            { value: 'raised', label: 'Request raised' },
            { value: 'effective', label: 'Effective date' },
          ]}
        />
      </div>
      <div>
        <div>
          <Text type="secondary">From – To</Text>
        </div>
        <DatePicker.RangePicker value={range} onChange={setRange} format="DD-MMM-YYYY" allowClear={false} />
      </div>
      <Button type="primary" loading={loading} onClick={download}>
        Download Report
      </Button>
    </Space>
  )
}

// ======================================================================= page
const EmployeeMovement = () => {
  const [activeTab, setActiveTab] = useState('pending')
  const [refreshKey, setRefreshKey] = useState(0)
  const [pendingCount, setPendingCount] = useState(0)
  const [canSeeAll, setCanSeeAll] = useState(false)
  const [me, setMe] = useState(null) // { ecode, canSeeAll, ownOnly } from RBAC role
  const [drawerId, setDrawerId] = useState(null)

  useEffect(() => {
    getEmployeeMovementMe()
      .then((res) => {
        setMe(res?.data || null)
        setCanSeeAll(!!res?.data?.canSeeAll)
      })
      .catch(() => setMe(null))
  }, [])
  const selfEcode = me?.ownOnly ? me.ecode : undefined

  // approve / reject modal
  const [acting, setActing] = useState(null) // { row, action }
  const [remarks, setRemarks] = useState('')
  const [checklist, setChecklist] = useState({})
  const [saving, setSaving] = useState(false)
  const isMobile = useIsMobile()

  const refresh =() => setRefreshKey((k) => k + 1)

  // action: 'approve' / 'reject' (from the drawer buttons), or empty (table action icon) -- the
  // approver then ticks Approve / Reject in the modal, like the Geofence / Regularize request pages.
  const openAct = (row, action) => {
    setActing({ row, action: action || null })
    setRemarks('')
    setChecklist({})
  }
  const pickAction = (action) => setActing((a) => (a ? { ...a, action } : a))

  // the releasing approver confirms handover before a location move: RELEASE (RM) or, since the
  // 15-Oct hierarchy rules, LOC_RELEASE (CM of the store / HOD for HO) which now does the release
  const needsChecklist =
    acting?.action === 'approve' &&
    ['RELEASE', 'LOC_RELEASE'].includes(acting?.row?.CurrentStepCode) &&
    acting?.row?.IsLocationChange
  const checklistDone = HANDOVER_ITEMS.every((h) => checklist[h.key])

  const submitAct = async () => {
    const { row, action } = acting
    if (!action) return toast.error('Please select Approve or Reject.')
    if (action === 'reject' && !remarks.trim()) return toast.error('Remarks is mandatory!')
    if (needsChecklist && !checklistDone) return toast.error('Confirm every handover item before releasing the employee.')
    setSaving(true)
    try {
      const res = await actOnEmployeeMovement(row.Id, {
        action,
        remarks: remarks.trim() || null,
        checklistJson: needsChecklist ? JSON.stringify(checklist) : null,
      })
      message.success(res?.message || 'Done.')
      setActing(null)
      refresh()
    } catch (e) {
      message.error(apiError(e, 'Action failed.'), 6)
    } finally {
      setSaving(false)
    }
  }

  // Tab layout follows the Regularize Requests page: Pending / Approved / Rejected first.
  const tabLabel = (text) => <span className="custom-tab-label">{text}</span>
  const tabs = [
    {
      key: 'pending',
      label: tabLabel(`Pending Movement Requests (${pendingCount})`),
      children: (
        <MovementTable
          scope="pending"
          refreshKey={refreshKey}
          onCount={setPendingCount}
          onOpen={setDrawerId}
          onAct={openAct}
          emptyText="Nothing waiting on you"
        />
      ),
    },
    {
      key: 'approved',
      label: tabLabel('Approved Movement Requests'),
      children: <MovementTable scope="approved" refreshKey={refreshKey} onOpen={setDrawerId} onAct={openAct} />,
    },
    {
      key: 'rejected',
      label: tabLabel('Rejected Movement Requests'),
      children: <MovementTable scope="rejected" refreshKey={refreshKey} onOpen={setDrawerId} onAct={openAct} />,
    },
  ]
  if (canSeeAll)
    tabs.push({
      key: 'all',
      label: tabLabel('All Requests'),
      children: (
        <MovementTable
          scope="all"
          showStatusFilter
          refreshKey={refreshKey}
          onOpen={setDrawerId}
          onAct={openAct}
          onForbidden={() => {
            setCanSeeAll(false)
            setActiveTab('pending')
          }}
        />
      ),
    })
  tabs.push(
    {
      key: 'mine',
      label: tabLabel('My Requests'),
      children: <MovementTable scope="mine" refreshKey={refreshKey} onOpen={setDrawerId} onAct={openAct} />,
    },
    {
      key: 'raise',
      label: tabLabel('Raise Request'),
      children: (
        <RaiseRequest
          selfEcode={selfEcode}
          onRaised={() => {
            refresh()
            setActiveTab('mine')
          }}
        />
      ),
    },
    {
      key: 'history',
      label: tabLabel(selfEcode ? 'My History' : 'Employee History'),
      children: <MovementHistory onOpen={setDrawerId} selfEcode={selfEcode} />,
    },
  )
  if (canSeeAll) tabs.push({ key: 'hod', label: tabLabel('Department HOD'), children: <DepartmentHodTab /> })
  if (me?.canReport) tabs.push({ key: 'report', label: tabLabel('Report'), children: <MovementReport /> })

  const row = acting?.row
  const isApply = row?.CurrentStepCode === 'APPLY'
  return (
    <>
      <ToastContainer position="top-right" autoClose={2000} />
      <Typography.Title level={4} style={{ marginTop: 0, marginBottom: 12 }}>
        Employee Movement
      </Typography.Title>
      <Tabs type="card" activeKey={activeTab} onChange={setActiveTab} items={tabs} destroyInactiveTabPane={false} />

      <MovementDrawer
        id={drawerId}
        open={!!drawerId}
        onClose={() => setDrawerId(null)}
        onChanged={refresh}
        onAct={(r, a) => {
          setDrawerId(null)
          openAct(r, a)
        }}
      />

      {/* Same approve / reject + remark modal pattern as the Geofence / Regularize request pages */}
      <Modal
        open={!!acting}
        title={row ? `Movement Request · ${row.RequestNo}${row.CurrentStepName ? ` · ${row.CurrentStepName}` : ''}` : ''}
        onCancel={() => setActing(null)}
        confirmLoading={saving}
        width={isMobile ? '95%' : 520}
        destroyOnClose
        footer={[
          <Button
            key="submit"
            type="primary"
            danger={acting?.action === 'reject'}
            loading={saving}
            onClick={submitAct}
            disabled={saving || !acting?.action || (needsChecklist && !checklistDone)}
            block={isMobile}
          >
            Submit
          </Button>,
        ]}
      >
        {row && (
          <Space direction="vertical" size="middle" style={{ width: '100%' }}>
            <div>
              <Text strong>
                {row.Ecode} - {row.EmployeeName}
              </Text>
              <div>
                <ChangeSummary row={row} />
              </div>
              <Text type="secondary">Effective {fmtDate(row.EffectiveDate)}</Text>
            </div>
            <div>
              <Checkbox checked={acting.action === 'approve'} onChange={() => pickAction('approve')} disabled={saving}>
                {isApply ? 'Apply to Employee Master' : 'Approve'}
              </Checkbox>
              <Checkbox checked={acting.action === 'reject'} onChange={() => pickAction('reject')} disabled={saving}>
                Reject
              </Checkbox>
            </div>
            {acting.action === 'approve' && isApply && (
              <Alert
                type="info"
                showIcon
                message={
                  row.IsLocationChange && row.LocationTransferType === 'TEMPORARY'
                    ? `Creates the temporary posting at ${row.ToLocationName || 'the new store'} till ${fmtDate(row.TempToDate)} (home store unchanged)${
                        row.IsDeptChange || row.IsRMChange || row.IsDesignationChange ? ' and writes the other changes to the Employee Master' : ''
                      }, then closes the request.`
                    : 'This writes the change to the Employee Master (location / department / RM / designation) and closes the request. Also update payroll, attendance/biometric mapping and IT access as per the SOP.'
                }
              />
            )}
            {acting.action === 'approve' && row.CurrentStepCode === 'HR_HEAD' && (
              <Alert
                type="info"
                showIcon
                message={`Approval allots a BGT seat from the BGT Seat Master for this movement. HR Head can approve; if there is no vacant BGT seat, the employee will be marked Excess. This is the final approval: the change goes to the Employee Master automatically -- ${
                  dayjs(row.EffectiveDate).isAfter(dayjs(), 'day') ? `on the effective date (${fmtDate(row.EffectiveDate)})` : 'right away'
                }.`}
              />
            )}
            {needsChecklist && (
              <div>
                <Text strong>Handover checklist</Text>
                <div>
                  {HANDOVER_ITEMS.map((h) => (
                    <div key={h.key}>
                      <Checkbox checked={!!checklist[h.key]} onChange={(e) => setChecklist((c) => ({ ...c, [h.key]: e.target.checked }))}>
                        {h.label}
                      </Checkbox>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div>
              <div style={{ marginBottom: 6, fontWeight: 500 }}>
                Remarks {acting.action === 'reject' && <span style={{ color: 'red' }}>*</span>}
              </div>
              <Input.TextArea
                autoSize={{ minRows: 3, maxRows: 6 }}
                maxLength={1000}
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                placeholder={acting.action === 'reject' ? 'Reason for rejecting (required)' : 'Enter remarks here...'}
                status={acting.action === 'reject' && !remarks.trim() ? 'error' : ''}
                disabled={saving}
                allowClear
              />
              <div style={{ marginTop: 4, fontSize: 12, color: acting.action === 'reject' && !remarks.trim() ? '#ff4d4f' : '#999' }}>
                {remarks.trim().length}/1000
              </div>
            </div>
          </Space>
        )}
      </Modal>
    </>
  )
}

export default EmployeeMovement
