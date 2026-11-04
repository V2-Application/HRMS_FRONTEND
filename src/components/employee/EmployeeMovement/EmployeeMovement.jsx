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
  Input,
  InputNumber,
  Modal,
  Radio,
  Row,
  Select,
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
import dayjs from 'dayjs'
import * as XLSX from 'xlsx'
import { useSelector } from 'react-redux'
import { useWatch } from 'antd/es/form/Form'
import SubDepartmentCascade from '../../shared/SubDepartmentCascade'
import {
  searchEmployeeDropdown,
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
  1: { label: 'Approved – applies on effective date', color: 'blue' },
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
const RaiseRequest = ({ onRaised }) => {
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

  const sameNote = (label) => <Text type="secondary">{label}</Text>

  return (
    <Form form={form} layout="vertical" onFinish={handleFinish} initialValues={{ types: [], effectiveDate: dayjs(), locationTransferType: 'PERMANENT' }}>
      <Row gutter={16}>
        <Col xs={24} md={12}>
          <Form.Item label="Employee" name="ecode" rules={[{ required: true, message: 'Select the employee' }]}>
            <EmployeePicker onPicked={loadEmployee} />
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
                type={seatLoading ? 'info' : seat?.IsAvailable ? 'success' : 'error'}
                message={
                  seatLoading
                    ? 'Checking BGT seat…'
                    : seat
                      ? seat.IsAvailable
                        ? `BGT seat available at the target -- budget ${seat.SeatBudget}, occupied ${seat.Occupied}, vacancy ${seat.Vacancy}.`
                        : `No vacant BGT seat at the target (budget ${seat.SeatBudget ?? 0}, occupied ${seat.Occupied ?? 0}). You can still raise it, but HR Head cannot approve until a seat is available.`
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
const MovementTable = ({ scope, refreshKey, onCount, onOpen, onAct, showStatusFilter, onForbidden }) => {
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(false)
  const [status, setStatus] = useState()
  const [search, setSearch] = useState('')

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

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return rows
    return rows.filter((r) => [r.RequestNo, r.Ecode, r.EmployeeName].some((x) => (x || '').toLowerCase().includes(q)))
  }, [rows, search])

  const exportExcel = () => {
    const data = filtered.map((r) => ({
      'Request No': r.RequestNo,
      'E-code': r.Ecode,
      Employee: r.EmployeeName,
      Changes: changeLines(r)
        .map(([k, f, t]) => `${k}: ${f} -> ${t}`)
        .join(' | '),
      'Effective Date': fmtDate(r.EffectiveDate),
      Reason: r.Reason,
      'Proposed CTC': r.ProposedCTC ?? '',
      Status: REQUEST_STATUS[r.StatusId]?.label || r.StatusId,
      'Current Step': r.CurrentStepName || '',
      'Waiting On': approverText(r),
      'Raised By': r.CreatedByName ? `${r.CreatedByName} (${r.CreatedByEcode})` : r.CreatedBy,
      'Raised On': fmtDateTime(r.CreatedOn),
      'Applied On': fmtDateTime(r.AppliedOn),
    }))
    const ws = XLSX.utils.json_to_sheet(data)
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Employee Movement')
    XLSX.writeFile(wb, `Employee_Movement_${scope}_${dayjs().format('YYYYMMDD_HHmm')}.xlsx`)
  }

  const columns = [
    {
      title: 'Request',
      dataIndex: 'RequestNo',
      width: 150,
      render: (v, r) => (
        <Button type="link" style={{ padding: 0 }} onClick={() => onOpen(r.Id)}>
          {v}
        </Button>
      ),
    },
    {
      title: 'Employee',
      dataIndex: 'Ecode',
      width: 200,
      render: (v, r) => (
        <div>
          <Text strong>{v}</Text>
          <div>{r.EmployeeName}</div>
        </div>
      ),
    },
    { title: 'Changes', key: 'changes', render: (_, r) => <ChangeSummary row={r} /> },
    { title: 'Effective', dataIndex: 'EffectiveDate', width: 120, render: fmtDate, sorter: (a, b) => dayjs(a.EffectiveDate) - dayjs(b.EffectiveDate) },
    { title: 'Status', dataIndex: 'StatusId', width: 170, render: (v) => statusTag(REQUEST_STATUS, v) },
    {
      title: 'Current step',
      key: 'step',
      width: 220,
      render: (_, r) =>
        r.CurrentStepName ? (
          <div>
            <div>{r.CurrentStepName}</div>
            <Text type="secondary">{approverText(r)}</Text>
          </div>
        ) : (
          '-'
        ),
    },
    {
      title: 'Action',
      key: 'action',
      width: 190,
      fixed: 'right',
      render: (_, r) =>
        r.canAct ? (
          <Space>
            <Tooltip title={r.CurrentStepCode === 'APPLY' ? 'Write the change to the Employee Master' : ''}>
              <Button type="primary" size="small" onClick={() => onAct(r, 'approve')}>
                {r.CurrentStepCode === 'APPLY' ? 'Apply' : 'Approve'}
              </Button>
            </Tooltip>
            <Button danger size="small" onClick={() => onAct(r, 'reject')}>
              Reject
            </Button>
          </Space>
        ) : (
          <Button size="small" onClick={() => onOpen(r.Id)}>
            View
          </Button>
        ),
    },
  ]

  return (
    <>
      <Space style={{ marginBottom: 12 }} wrap>
        <Input.Search allowClear placeholder="Search request / E-code / name" onChange={(e) => setSearch(e.target.value)} style={{ width: 280 }} />
        {showStatusFilter && (
          <Select
            allowClear
            placeholder="All statuses"
            style={{ width: 220 }}
            value={status}
            onChange={setStatus}
            options={Object.entries(REQUEST_STATUS).map(([k, v]) => ({ value: Number(k), label: v.label }))}
          />
        )}
        <Button onClick={load}>Refresh</Button>
        {scope === 'all' && (
          <Tooltip title="Approved requests are applied to the Employee Master automatically every night on their effective date. This runs it now.">
            <Button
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
        <Button onClick={exportExcel} disabled={!filtered.length}>
          Export Excel
        </Button>
      </Space>
      <Table
        rowKey="Id"
        size="small"
        loading={loading}
        columns={columns}
        dataSource={filtered}
        scroll={{ x: 1200 }}
        pagination={{ pageSize: 20, showSizeChanger: true }}
        locale={{ emptyText: <Empty description={scope === 'pending' ? 'Nothing waiting on you' : 'No requests'} /> }}
      />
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
const MovementHistory = ({ onOpen }) => {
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

  const emp = data?.employee
  const requests = data?.requests || []
  return (
    <>
      <Row gutter={16} style={{ marginBottom: 12 }}>
        <Col xs={24} md={12}>
          <EmployeePicker
            value={ecode}
            onChange={setEcode}
            onPicked={load}
            placeholder="Search the employee (E-code or name) to see their movement history"
          />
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

  const save = async (deptId, ecode) => {
    setSaving(deptId)
    try {
      const res = await setDepartmentHod(deptId, ecode || '')
      message.success(res?.message || 'Saved.')
      setPicked((p) => ({ ...p, [deptId]: undefined }))
      load()
    } catch (e) {
      message.error(apiError(e, 'Could not save.'))
    } finally {
      setSaving(null)
    }
  }

  const q = search.trim().toLowerCase()
  const data = q ? rows.filter((r) => [r.DepartmentName, r.HODEcode, r.HODName].some((x) => (x || '').toLowerCase().includes(q))) : rows

  return (
    <>
      <Alert
        style={{ marginBottom: 12 }}
        showIcon
        type="info"
        message="Head Office (RH01 / RH02) location movements are released and received by the department's HOD. Store movements use the Cluster Manager from the store's reporting chain."
      />
      <Space style={{ marginBottom: 12 }} wrap>
        <Input.Search allowClear placeholder="Search department / HOD" onChange={(e) => setSearch(e.target.value)} style={{ width: 280 }} />
        <Button onClick={load}>Refresh</Button>
        <Text type="secondary">
          {rows.filter((r) => r.HODEcode).length} of {rows.length} departments have an HOD
        </Text>
      </Space>
      <Table
        rowKey="DepartmentId"
        size="small"
        loading={loading}
        dataSource={data}
        pagination={{ pageSize: 20, showSizeChanger: true }}
        columns={[
          { title: 'Department', dataIndex: 'DepartmentName', sorter: (a, b) => (a.DepartmentName || '').localeCompare(b.DepartmentName || '') },
          {
            title: 'Current HOD',
            key: 'hod',
            render: (_, r) =>
              r.HODEcode ? (
                <span>
                  {r.HODName} ({r.HODEcode}) {r.HODActive === false && <Tag color="red">inactive</Tag>}
                </span>
              ) : (
                <Tag>not set</Tag>
              ),
          },
          {
            title: 'Set / change HOD',
            key: 'set',
            width: 420,
            render: (_, r) => (
              <Space>
                <div style={{ width: 280 }}>
                  <EmployeePicker value={picked[r.DepartmentId]} onChange={(v) => setPicked((p) => ({ ...p, [r.DepartmentId]: v }))} placeholder="Search employee" />
                </div>
                <Button type="primary" size="small" disabled={!picked[r.DepartmentId]} loading={saving === r.DepartmentId} onClick={() => save(r.DepartmentId, picked[r.DepartmentId])}>
                  Save
                </Button>
                {r.HODEcode && (
                  <Button size="small" danger onClick={() => save(r.DepartmentId, '')}>
                    Clear
                  </Button>
                )}
              </Space>
            ),
          },
        ]}
      />
    </>
  )
}

// ======================================================================= page
const EmployeeMovement = () => {
  const [activeTab, setActiveTab] = useState('pending')
  const [refreshKey, setRefreshKey] = useState(0)
  const [pendingCount, setPendingCount] = useState(0)
  const [canSeeAll, setCanSeeAll] = useState(true)
  const [drawerId, setDrawerId] = useState(null)

  // approve / reject modal
  const [acting, setActing] = useState(null) // { row, action }
  const [remarks, setRemarks] = useState('')
  const [checklist, setChecklist] = useState({})
  const [saving, setSaving] = useState(false)

  const refresh = () => setRefreshKey((k) => k + 1)

  const openAct = (row, action) => {
    setActing({ row, action })
    setRemarks('')
    setChecklist({})
  }

  // the releasing approver confirms handover before a location move: RELEASE (RM) or, since the
  // 15-Oct hierarchy rules, LOC_RELEASE (CM of the store / HOD for HO) which now does the release
  const needsChecklist =
    acting?.action === 'approve' &&
    ['RELEASE', 'LOC_RELEASE'].includes(acting?.row?.CurrentStepCode) &&
    acting?.row?.IsLocationChange
  const checklistDone = HANDOVER_ITEMS.every((h) => checklist[h.key])

  const submitAct = async () => {
    const { row, action } = acting
    if (action === 'reject' && !remarks.trim()) return message.warning('Remarks are required to reject.')
    if (needsChecklist && !checklistDone) return message.warning('Confirm every handover item before releasing the employee.')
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

  const tabs = [
    {
      key: 'pending',
      label: `My Approvals (${pendingCount})`,
      children: <MovementTable scope="pending" refreshKey={refreshKey} onCount={setPendingCount} onOpen={setDrawerId} onAct={openAct} />,
    },
    {
      key: 'raise',
      label: 'Raise Request',
      children: (
        <RaiseRequest
          onRaised={() => {
            refresh()
            setActiveTab('mine')
          }}
        />
      ),
    },
    {
      key: 'mine',
      label: 'My Requests',
      children: <MovementTable scope="mine" refreshKey={refreshKey} onOpen={setDrawerId} onAct={openAct} />,
    },
    {
      key: 'history',
      label: 'Employee History',
      children: <MovementHistory onOpen={setDrawerId} />,
    },
  ]
  if (canSeeAll)
    tabs.push({
      key: 'all',
      label: 'All Requests',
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
  if (canSeeAll) tabs.push({ key: 'hod', label: 'Department HOD', children: <DepartmentHodTab /> })

  const row = acting?.row
  return (
    <Card title="Employee Movement" extra={<Text type="secondary">Location · Department · Reporting Manager · Designation</Text>}>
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

      <Modal
        open={!!acting}
        title={
          row
            ? `${acting.action === 'reject' ? 'Reject' : row.CurrentStepCode === 'APPLY' ? 'Apply' : 'Approve'} · ${row.RequestNo} · ${row.CurrentStepName || ''}`
            : ''
        }
        okText={acting?.action === 'reject' ? 'Reject' : row?.CurrentStepCode === 'APPLY' ? 'Apply to Employee Master' : 'Approve'}
        okButtonProps={{ danger: acting?.action === 'reject', loading: saving, disabled: needsChecklist && !checklistDone }}
        onOk={submitAct}
        onCancel={() => setActing(null)}
        destroyOnClose
      >
        {row && (
          <>
            <div style={{ marginBottom: 12 }}>
              <Text strong>
                {row.Ecode} - {row.EmployeeName}
              </Text>
              <div>
                <ChangeSummary row={row} />
              </div>
              <Text type="secondary">Effective {fmtDate(row.EffectiveDate)}</Text>
            </div>
            {acting.action === 'approve' && row.CurrentStepCode === 'APPLY' && (
              <Alert
                type="info"
                showIcon
                style={{ marginBottom: 12 }}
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
                style={{ marginBottom: 12 }}
                message={`Approval checks the BGT Seat Master for this movement (a vacant seat at the target, or the employee's current seat within budget) and is blocked if the seat is not budgeted. This is the final approval: the change goes to the Employee Master automatically -- ${
                  dayjs(row.EffectiveDate).isAfter(dayjs(), 'day') ? `on the effective date (${fmtDate(row.EffectiveDate)})` : 'right away'
                }.`}
              />
            )}
            {needsChecklist && (
              <div style={{ marginBottom: 12 }}>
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
            <Input.TextArea
              rows={3}
              maxLength={1000}
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder={acting.action === 'reject' ? 'Reason for rejecting (required)' : 'Remarks (optional)'}
            />
          </>
        )}
      </Modal>
    </Card>
  )
}

export default EmployeeMovement
