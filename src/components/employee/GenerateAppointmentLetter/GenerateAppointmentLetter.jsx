import React, { useEffect, useMemo, useState } from 'react'
import {
  Card,
  Button,
  Form,
  Input,
  InputNumber,
  DatePicker,
  Row,
  Col,
  Tabs,
  Select,
  Table,
  message,
  Alert,
  Tag,
  Spin,
} from 'antd'
import dayjs from 'dayjs'
import { useSelector } from 'react-redux'
import { useWatch } from 'antd/es/form/Form'
import { fetchStoreMinWages, searchEmployeeDropdown, getEmployeeById } from '../../../services/Services'
import AppointmentLetterTemplate from '../../../views/widgets/AppointmentLetterTemplate'
import {
  calculateOfferSalary,
  buildBreakupRows,
  BONUS_TYPES,
  CALCULATE_FROM,
  DEFAULT_BONUS_PERCENT,
  STAT_BONUS_BASIC_LIMIT,
  PF_RULES,
} from '../../../utils/offerSalaryCalculator'

/**
 * Generate Appointment Letter -- standalone page (/employees/generate-appointment-letter).
 *
 * Built like the Generate Offer Letter page:
 *   - the SAME salary calculation (src/utils/offerSalaryCalculator.js, a cell-by-cell
 *     copy of Salary_Calculator_MW_v4_Wages.xlsx): gross or in-hand, bonus type, and
 *     the store's minimum wage as the floor under Basic; below the MW is blocked;
 *   - the OLD appointment letter template (views/widgets/AppointmentLetterTemplate),
 *     untouched, so the letter looks exactly like the one from Document Generate.
 *
 * The old AppointmentLetterModal (Document Generate page) is not changed.
 */
const GenerateAppointmentLetter = () => {
  const [form] = Form.useForm()
  const [letterData, setLetterData] = useState(null)
  const [showTemplate, setShowTemplate] = useState(false)
  const [loading, setLoading] = useState(false)

  const { Designation, Location, Department } = useSelector((state) => state.dropdown.response || {})

  const [stores, setStores] = useState([])

  // employee picker
  const [empOptions, setEmpOptions] = useState([])
  const [empSearching, setEmpSearching] = useState(false)
  const [empLoading, setEmpLoading] = useState(false)
  const [empSearchText, setEmpSearchText] = useState('')

  const calculateFrom = useWatch('calculateFrom', form)
  const amount = useWatch('amount', form)
  const bonusType = useWatch('bonusType', form)
  const bonusPercent = useWatch('bonusPercent', form)
  const storeCode = useWatch('storeCode', form)
  const pfRule = useWatch('pfRule', form)

  const selectedStore = useMemo(() => stores.find((s) => s.stCode === storeCode) || null, [stores, storeCode])
  const minWage = Number(selectedStore?.minWage) || 0

  // Same live calculation as the offer letter page.
  const result = useMemo(
    () =>
      calculateOfferSalary({
        calculateFrom,
        gross: calculateFrom === 'INHAND' ? 0 : amount,
        inHand: calculateFrom === 'INHAND' ? amount : 0,
        bonusType,
        bonusPercent: (Number(bonusPercent) || 0) / 100,
        minWage,
        pfRule,
      }),
    [calculateFrom, amount, bonusType, bonusPercent, minWage, pfRule],
  )

  const breakupRows = useMemo(() => buildBreakupRows(result), [result])

  useEffect(() => {
    setShowTemplate(!!letterData)
  }, [letterData])

  useEffect(() => {
    const loadStores = async () => {
      try {
        const response = await fetchStoreMinWages()
        if (response.status === 200) setStores(response.data?.data || [])
      } catch (error) {
        const msg = error?.response?.data?.message
        if (msg) message.error(msg)
        console.error('store min wage error:', error)
      }
    }
    loadStores()
  }, [])

  // --- employee search (debounced) -----------------------------------------
  useEffect(() => {
    if (empSearchText.trim().length < 2) {
      setEmpOptions([])
      return undefined
    }
    setEmpSearching(true)
    const timer = setTimeout(async () => {
      try {
        const res = await searchEmployeeDropdown(empSearchText.trim())
        setEmpOptions(res?.data?.employees || [])
      } catch (e) {
        setEmpOptions([])
      } finally {
        setEmpSearching(false)
      }
    }, 600)
    return () => clearTimeout(timer)
  }, [empSearchText])

  // Pick an existing employee: fill the form from their record. Everything stays
  // editable -- the letter may be issued with a revised designation or salary.
  const handlePickEmployee = async (employeeId) => {
    const hit = empOptions.find((e) => e.employeeId === employeeId)
    if (!employeeId) return
    setEmpLoading(true)
    try {
      const res = await getEmployeeById(employeeId)
      const ci = res?.data?.data?.candidateInfo || {}
      const toId = (v) => (v === null || v === undefined || v === '' ? undefined : Number(v))
      const stCode = hit?.stCode || hit?.storeCode
      form.setFieldsValue({
        candidateName: (ci.fullName || hit?.fullName || '').replace(/\s+/g, ' ').trim(),
        ecode: ci.empCode || hit?.ecode,
        email: ci.emailAddress || hit?.emailAddress,
        department: toId(ci.department),
        position: toId(ci.designation),
        locationName: toId(ci.location),
        joiningDate: ci.joiningDate ? dayjs(ci.joiningDate) : undefined,
        storeCode: stores.some((s) => s.stCode === stCode) ? stCode : form.getFieldValue('storeCode'),
        calculateFrom: 'GROSS',
        amount: Number(ci.grossSalary) > 0 ? Math.round(Number(ci.grossSalary)) : form.getFieldValue('amount'),
      })
      message.success(`Filled from ${ci.empCode || hit?.ecode}. Check the details and the salary before generating.`)
    } catch (e) {
      message.error('Could not load that employee. Fill the details by hand.')
    } finally {
      setEmpLoading(false)
    }
  }

  const nameById = (type, id) => {
    if (type === 'Department') return Department?.find((d) => d.departmentId === id)?.departmentName ?? null
    if (type === 'Location') return Location?.find((l) => l.locationId === id)?.locationName ?? null
    if (type === 'Designation') return Designation?.find((d) => d.designationId === id)?.designationName ?? null
    return null
  }

  const money = (v) => (v == null ? '' : Number(v).toLocaleString('en-IN'))

  const handleFinish = (values) => {
    if (!result?.monthly?.gross) {
      message.error('Enter a gross or in-hand amount before generating the letter.')
      return
    }
    if (result.meta.blocked) {
      message.error(
        `₹${money(result.meta.targetGross)} is below the minimum wage of ₹${money(minWage)} at ` +
          `${selectedStore?.storeName ?? 'this store'}. The appointment would not be compliant — ` +
          `raise the amount or pick a different store.`,
      )
      return
    }
    if (!storeCode) {
      message.error('Select a store — the minimum wage sets the Basic floor.')
      return
    }

    setLoading(true)
    const { monthly, yearly } = result

    // Keys and ORDER exactly as the old AppointmentLetterModal builds them: the old
    // template prints the Annexure rows in this insertion order and bolds rows by
    // position, so keeping the order keeps the letter identical to the old one.
    const salaryDetails = {
      grossSalary: monthly.gross,
      basicPay: monthly.basic,
      hra: monthly.hra,
      specialAllowances: monthly.specialAllowance,
      deducation: null,
      epf: monthly.epf,
      esic: monthly.esic,
      bonus: monthly.bonus,
      gratuity: monthly.gratuity,
      grossBenefits: monthly.totalBenefits,
      cost_to_company: monthly.ctc,
      salary: yearly.gross,
    }

    const payload = {
      ...values,
      department: nameById('Department', values.department),
      position: nameById('Designation', values.position),
      locationName: nameById('Location', values.locationName),
      joiningDate: values.joiningDate.format('MMMM D, YYYY'),
      offerDate: values.appointmentDate.format('MMMM D, YYYY'), // letter date + "effective from"
      offerLetterData: values.offerLetterData.format('MMMM D, YYYY'), // "our letter of offer dated ..."
      salary: yearly.gross,
      ecode: String(values.ecode || '').trim().toUpperCase(),
      salaryDetails,
    }

    setTimeout(() => {
      setLetterData(payload)
      setLoading(false)
    }, 300)
  }

  const columns = [
    { title: 'Particulars', dataIndex: 'particulars', key: 'particulars' },
    { title: 'Amount (P.M)', dataIndex: 'amountPM', key: 'amountPM', align: 'right', render: money },
    { title: 'Amount (P.A)', dataIndex: 'amountPA', key: 'amountPA', align: 'right', render: money },
  ]

  const detailsTab = (
    <Row gutter={16}>
      <Col span={24}>
        <Form.Item label="Find employee (optional — fills the details below)">
          <Select
            showSearch
            allowClear
            filterOption={false}
            placeholder="Type ecode or name (min 2 characters)"
            onSearch={setEmpSearchText}
            onChange={handlePickEmployee}
            loading={empSearching || empLoading}
            notFoundContent={empSearching ? <Spin size="small" /> : null}
            style={{ maxWidth: 520 }}
          >
            {empOptions.map((e) => (
              <Select.Option key={e.employeeId} value={e.employeeId}>
                {`${e.ecode} — ${String(e.fullName || '').replace(/\s+/g, ' ')}${
                  e.designationName ? ` · ${e.designationName}` : ''
                }${e.locationName ? ` · ${e.locationName}` : ''}`}
              </Select.Option>
            ))}
          </Select>
        </Form.Item>
      </Col>

      <Col span={8}>
        <Form.Item name="candidateName" label="Employee Name" rules={[{ required: true }]}>
          <Input placeholder="Full name as it should appear on the letter" />
        </Form.Item>
      </Col>

      {/* The letter's Ref. No. is built from the ecode, and it is printed under the name. */}
      <Col span={8}>
        <Form.Item
          name="ecode"
          label="Employee Code"
          rules={[{ required: true, message: 'Ecode is required — it is printed in the Ref. No.' }]}
        >
          <Input placeholder="e.g. V41797" />
        </Form.Item>
      </Col>

      <Col span={8}>
        <Form.Item name="email" label="Email ID" rules={[{ type: 'email' }]}>
          <Input />
        </Form.Item>
      </Col>

      <Col span={8}>
        <Form.Item
          name="storeCode"
          label="Store"
          rules={[{ required: true, message: 'Store is required — it sets the minimum wage' }]}
        >
          <Select
            placeholder="Search by code, store or state"
            allowClear
            showSearch
            optionFilterProp="children"
            filterOption={(input, option) =>
              String(option?.children ?? '').toLowerCase().includes(input.toLowerCase())
            }
          >
            {stores?.map((st) => (
              <Select.Option key={st.stCode} value={st.stCode}>
                {`${st.stCode} — ${st.storeName}${st.stateName ? ` (${st.stateName})` : ''} · ${
                  st.hasMinWage ? `MW ₹${Number(st.minWage).toLocaleString('en-IN')}` : 'no minimum wage on file'
                }`}
              </Select.Option>
            ))}
          </Select>
        </Form.Item>
      </Col>

      <Col span={8}>
        <Form.Item
          label="Department"
          name="department"
          rules={[{ required: true, message: 'Please select department' }]}
        >
          <Select showSearch optionFilterProp="children" placeholder="Select Department">
            {Department?.map((d) => (
              <Select.Option value={d.departmentId} key={d.departmentId}>
                {d.departmentName}
              </Select.Option>
            ))}
          </Select>
        </Form.Item>
      </Col>

      <Col span={8}>
        <Form.Item label="Designation" name="position" rules={[{ required: true, message: 'Please select designation' }]}>
          <Select showSearch optionFilterProp="children" placeholder="Select Designation">
            {Designation?.map((d) => (
              <Select.Option value={d.designationId} key={d.designationId}>
                {d.designationName}
              </Select.Option>
            ))}
          </Select>
        </Form.Item>
      </Col>

      <Col span={8}>
        <Form.Item label="Location" name="locationName" rules={[{ required: true, message: 'Please select location' }]}>
          <Select showSearch optionFilterProp="children" placeholder="Select Location" allowClear>
            {Location?.map((l) => (
              <Select.Option value={l.locationId} key={l.locationId}>
                {l.locationName}
              </Select.Option>
            ))}
          </Select>
        </Form.Item>
      </Col>

      <Col span={8}>
        <Form.Item
          name="appointmentDate"
          label="Appointment / Effective From Date"
          rules={[{ required: true }]}
          tooltip="Printed as the letter date and as 'appointment is effective from'"
        >
          <DatePicker format="MMMM D, YYYY" style={{ width: '100%' }} />
        </Form.Item>
      </Col>

      <Col span={8}>
        <Form.Item
          name="offerLetterData"
          label="Offer Letter Date"
          rules={[{ required: true }]}
          tooltip="Printed as 'Further to our letter of offer dated ...'"
        >
          <DatePicker format="MMMM D, YYYY" style={{ width: '100%' }} />
        </Form.Item>
      </Col>

      <Col span={8}>
        <Form.Item name="joiningDate" label="Joining Date" rules={[{ required: true }]}>
          <DatePicker format="MMMM D, YYYY" style={{ width: '100%' }} />
        </Form.Item>
      </Col>

      <Col span={8}>
        <Form.Item
          initialValue="none"
          name="hrName"
          label="HR Name (signature)"
          rules={[
            { required: true, message: 'Please select an HR' },
            () => ({
              validator: (_, value) =>
                value && value !== 'none' ? Promise.resolve() : Promise.reject(new Error('Please select a valid HR')),
            }),
          ]}
        >
          <Select showSearch optionFilterProp="children">
            <Select.Option value="none">Select HR</Select.Option>
            <Select.Option value="Ruchi Dubey">Ruchi Dubey</Select.Option>
            <Select.Option value="Abhishek Kumar">Abhishek Kumar</Select.Option>
            <Select.Option value="Khushboo Jha">Khushboo Jha</Select.Option>
            <Select.Option value="Narad Sah">Narad Sah</Select.Option>
            <Select.Option value="Sakshi">Sakshi</Select.Option>
          </Select>
        </Form.Item>
      </Col>

      {/* Only the names the old template holds a signature image for. */}
      <Col span={8}>
        <Form.Item initialValue="none" label="Zonal Head (signature)" name="reportingManager">
          <Select showSearch optionFilterProp="children">
            <Select.Option value="none">None</Select.Option>
            <Select.Option value="Arun Nardia">Arun Nardia</Select.Option>
            <Select.Option value="Mohit Singhal">Mohit Singhal</Select.Option>
            <Select.Option value="Khushal Kumar">Khushal Kumar</Select.Option>
          </Select>
        </Form.Item>
      </Col>
    </Row>
  )

  const salaryTab = (
    <div>
      <Row gutter={16}>
        <Col span={12}>
          <Form.Item name="pfRule" label="PF Rule" initialValue="NEW" rules={[{ required: true }]}>
            <Select>
              {Object.entries(PF_RULES).map(([value, r]) => (
                <Select.Option key={value} value={value}>
                  {r.label}
                </Select.Option>
              ))}
            </Select>
          </Form.Item>
        </Col>
      </Row>
      <Row gutter={16}>
        <Col span={6}>
          <Form.Item name="calculateFrom" label="Calculate From" initialValue="GROSS" rules={[{ required: true }]}>
            <Select>
              {CALCULATE_FROM.map((o) => (
                <Select.Option key={o.value} value={o.value}>
                  {o.label}
                </Select.Option>
              ))}
            </Select>
          </Form.Item>
        </Col>

        <Col span={6}>
          <Form.Item
            name="amount"
            label={calculateFrom === 'INHAND' ? 'In-Hand (per month)' : 'Gross (per month)'}
            rules={[{ required: true, message: 'Amount is required' }]}
          >
            <InputNumber
              style={{ width: '100%' }}
              min={0}
              step={1000}
              controls={false}
              formatter={(v) => (v ? `₹ ${Number(v).toLocaleString('en-IN')}` : '')}
              parser={(v) => (v ? v.replace(/[^\d.]/g, '') : '')}
            />
          </Form.Item>
        </Col>

        <Col span={6}>
          <Form.Item name="bonusType" label="Bonus Type" initialValue="NO" rules={[{ required: true }]}>
            <Select>
              {BONUS_TYPES.map((o) => (
                <Select.Option key={o.value} value={o.value}>
                  {o.label}
                </Select.Option>
              ))}
            </Select>
          </Form.Item>
        </Col>

        <Col span={6}>
          <Form.Item name="bonusPercent" label="Bonus %" initialValue={Number((DEFAULT_BONUS_PERCENT * 100).toFixed(4))}>
            <InputNumber
              style={{ width: '100%' }}
              min={0}
              max={100}
              step={0.0001}
              disabled={bonusType === 'NO'}
              addonAfter="%"
            />
          </Form.Item>
        </Col>
      </Row>

      {result?.monthly?.gross > 0 && (
        <div style={{ marginBottom: 12 }}>
          <Tag color="blue">
            Basic is {(result.meta.basicShare * 100).toFixed(1)}% of wages (gross + bonus ₹{money(result.meta.wages)})
          </Tag>
          <Tag color={result.meta.esicApplicable ? 'green' : 'default'}>
            ESIC {result.meta.esicApplicable ? 'applicable' : 'not applicable'}
          </Tag>
          <Tag color="default">In-hand ₹ {money(result.monthly.inHand)} / month</Tag>
          <Tag color="default">Employee PF ₹ {money(result.monthly.pfEmployee)}</Tag>
          {result.meta.epfCapped && <Tag color="orange">EPF capped at ₹{money(result.meta.epfCap)}</Tag>}
          {result.meta.pfEmployeeCapped && (
            <Tag color="orange">Employee PF capped at ₹{money(result.meta.pfEmployeeCap)}</Tag>
          )}
          {result.meta.bonusForcedToStat && <Tag color="blue">Basic ≤ ₹21,000 — bonus forced to Statutory</Tag>}
          {minWage > 0 && (
            <Tag
              color={
                result.meta.mwStatus === 'BELOW_MW'
                  ? 'red'
                  : result.meta.mwStatus === 'RAISED_TO_MW' || result.meta.mwStatus === 'BONUS_BAND'
                    ? 'orange'
                    : 'green'
              }
            >
              {selectedStore?.stCode} min wage ₹{money(minWage)} — {result.meta.mwMessage}
            </Tag>
          )}
          {!storeCode && <Tag color="orange">Select a store to apply its minimum wage</Tag>}
          {storeCode && selectedStore && !selectedStore.hasMinWage && (
            <Tag color="orange">
              {selectedStore.stCode} has no minimum wage on file — Basic is a plain 50% of wages, with no floor applied
            </Tag>
          )}
          {result.monthly.basic > STAT_BONUS_BASIC_LIMIT && (
            <Tag color="default">Basic above ₹{money(STAT_BONUS_BASIC_LIMIT)} — bonus type is yours to choose</Tag>
          )}
        </div>
      )}

      <Table
        dataSource={breakupRows}
        columns={columns}
        pagination={false}
        size="small"
        rowClassName={(record) =>
          ['Gross Salary', 'Gross Benefits', 'CTC'].includes(record.particulars) ? 'highlight-bold-row' : ''
        }
      />
    </div>
  )

  if (showTemplate && letterData) {
    return (
      <Card title="Appointment Letter">
        <AppointmentLetterTemplate
          offerData={letterData}
          showTemplate={showTemplate}
          setshowTemplate={(v) => {
            setShowTemplate(v)
            if (!v) setLetterData(null)
          }}
          setofferLetterModels={() => {}}
          ApplicationListData={() => {}}
        />
      </Card>
    )
  }

  return (
    <Card title="Generate Appointment Letter">
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="Same salary calculation as the offer letter"
        description="Basic, HRA and Special Allowance are split per the approved salary structure (v4, with the store's minimum wage as the floor); EPF, ESIC, Bonus and Gratuity follow from Basic. Pick an existing employee to fill the details, or type them in."
      />

      <Form form={form} layout="vertical" onFinish={handleFinish}>
        <Tabs
          type="card"
          defaultActiveKey="1"
          items={[
            { key: '1', label: 'Appointment Letter Details', children: detailsTab },
            { key: '2', label: 'Salary Structure', children: salaryTab },
          ]}
        />

        <div style={{ marginTop: 24 }}>
          <Button type="primary" htmlType="submit" block loading={loading}>
            Generate Appointment Letter
          </Button>
        </div>
      </Form>
    </Card>
  )
}

export default GenerateAppointmentLetter
