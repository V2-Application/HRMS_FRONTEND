import React, { useEffect, useMemo, useState } from 'react'
import { Card, Button, Form, Input, InputNumber, DatePicker, Row, Col, Tabs, Select, Table, message, Alert, Tag } from 'antd'
import { useSelector } from 'react-redux'
import { useWatch } from 'antd/es/form/Form'
import { fetchStoreMinWages } from '../../../services/Services'
import ApplicantOfferLetterTemplate from '../ApplicantOfferLetterModal/ApplicantOfferLetterTemplate'
import {
  calculateOfferSalary,
  buildBreakupRows,
  BONUS_TYPES,
  CALCULATE_FROM,
  DEFAULT_BONUS_PERCENT,
  STAT_BONUS_BASIC_LIMIT,
} from '../../../utils/offerSalaryCalculator'

/**
 * Generate Offer Letter — standalone page.
 *
 * Same form fields and the SAME letter template as the Applicant List's offer
 * letter modal (ApplicantOfferLetterModal), so a letter produced here is
 * indistinguishable from one produced there.
 *
 * The one deliberate difference is the salary structure. The modal derives the
 * breakup from an annual figure with a fixed 50%/15,100 basic rule. This page
 * uses the structure from Salary_Calculator_MW_v4_Wages.xlsx instead: the user picks
 * whether they are quoting GROSS or IN-HAND, and the bonus treatment, and every
 * component follows from that. See src/utils/offerSalaryCalculator.js, which is
 * a cell-by-cell transcription of that sheet.
 *
 * The modal is untouched — the Applicant List keeps working exactly as it does.
 */
const GenerateOfferLetter = () => {
  const [form] = Form.useForm()
  const [offerData, setOfferData] = useState(null)
  const [showTemplate, setShowTemplate] = useState(false)
  const [loading, setLoading] = useState(false)

  const { Designation, Location, Department } = useSelector(
    (state) => state.dropdown.response || {},
  )

  const [stores, setStores] = useState([])

  const calculateFrom = useWatch('calculateFrom', form)
  const amount = useWatch('amount', form)
  const bonusType = useWatch('bonusType', form)
  const bonusPercent = useWatch('bonusPercent', form)
  const officeType = useWatch('officeType', form)
  const storeCode = useWatch('storeCode', form)

  const selectedStore = useMemo(
    () => stores.find((s) => s.stCode === storeCode) || null,
    [stores, storeCode],
  )
  const minWage = Number(selectedStore?.minWage) || 0

  // Recomputed on every keystroke rather than on a button, so the breakup tab is
  // never showing figures that belong to an older amount or a different store.
  const result = useMemo(
    () =>
      calculateOfferSalary({
        calculateFrom,
        gross: calculateFrom === 'INHAND' ? 0 : amount,
        inHand: calculateFrom === 'INHAND' ? amount : 0,
        bonusType,
        bonusPercent: (Number(bonusPercent) || 0) / 100,
        minWage,
      }),
    [calculateFrom, amount, bonusType, bonusPercent, minWage],
  )

  const breakupRows = useMemo(() => buildBreakupRows(result), [result])

  useEffect(() => {
    setShowTemplate(!!offerData)
  }, [offerData])

  // --- Store-wise minimum wages -------------------------------------------
  // The v3 structure raises Basic to the STORE's minimum wage, so the wage has
  // to come from the store, not the state: Uttar Pradesh alone runs Sitapur at
  // 12,356 and Varanasi-2 at 13,006. Unlike the Applicant List modal there is
  // no 30,000 ceiling on the check — the floor is applied at every salary,
  // because it changes Basic rather than merely validating the gross.
  useEffect(() => {
    const loadStores = async () => {
      try {
        const response = await fetchStoreMinWages()
        if (response.status === 200) setStores(response.data?.data || [])
      } catch (error) {
        const msg = error?.response?.data?.message
        if (msg) message.error(msg)
        // Non-fatal: without the list the store picker is simply empty and the
        // calculator falls back to a plain 50% basic with no floor.
        console.error('store min wage error:', error)
      }
    }
    loadStores()
  }, [])

  useEffect(() => {
    form.setFieldsValue({ officeAddress: undefined })
  }, [officeType])

  const nameById = (type, id) => {
    if (type === 'Department') return Department?.find((d) => d.departmentId === id)?.departmentName ?? null
    if (type === 'Location') return Location?.find((l) => l.locationId === id)?.locationName ?? null
    if (type === 'Designation') return Designation?.find((d) => d.designationId === id)?.designationName ?? null
    return null
  }

  const handleFinish = (values) => {
    if (!result?.monthly?.gross) {
      message.error('Enter a gross or in-hand amount before generating the letter.')
      return
    }

    // Blocks the letter rather than warning: issuing an offer below the state
    // minimum wage is not something to leave to the user noticing a red tag.
    if (result.meta.blocked) {
      message.error(
        `₹${money(result.meta.targetGross)} is below the minimum wage of ₹${money(minWage)} at ` +
          `${selectedStore?.storeName ?? 'this store'}. The offer would not be compliant — ` +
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

    // Mapped onto the key names the shared template already reads, so no change
    // to ApplicantOfferLetterTemplate is needed.
    const salaryDetails = {
      basicPay: monthly.basic,
      hra: monthly.hra,
      specialAllowances: monthly.specialAllowance,
      grossSalary: monthly.gross,
      epf: monthly.epf,
      esic: monthly.esic,
      bonus: monthly.bonus,
      gratuity: monthly.gratuity,
      grossBenefits: monthly.totalBenefits,
      cost_to_company: monthly.ctc,
      salary: yearly.gross, // the template prints this as the annual figure
    }

    const payload = {
      ...values,
      department: nameById('Department', values.department),
      position: nameById('Designation', values.position),
      locationName: nameById('Location', values.locationName),
      joiningDate: values.joiningDate.format('MMMM D, YYYY'),
      offerDate: values.offerDate.format('MMMM D, YYYY'),
      salary: yearly.gross,
      isBonusApplicable: values.bonusType !== 'NO',
      salaryDetails,
    }

    setTimeout(() => {
      setOfferData(payload)
      setLoading(false)
    }, 300)
  }

  const money = (v) => (v == null ? '' : Number(v).toLocaleString('en-IN'))

  const columns = [
    { title: 'Particulars', dataIndex: 'particulars', key: 'particulars' },
    { title: 'Amount (P.M)', dataIndex: 'amountPM', key: 'amountPM', align: 'right', render: money },
    { title: 'Amount (P.A)', dataIndex: 'amountPA', key: 'amountPA', align: 'right', render: money },
  ]

  const detailsTab = (
    <Row gutter={16}>
      <Col span={4}>
        <Form.Item name="salutation" label="Title" initialValue="Mr." rules={[{ required: true }]}>
          <Select>
            <Select.Option value="Mr.">Mr.</Select.Option>
            <Select.Option value="Mrs.">Mrs.</Select.Option>
            <Select.Option value="Miss">Miss</Select.Option>
          </Select>
        </Form.Item>
      </Col>

      {/* Typed by hand on purpose: an offer letter often goes to someone who is
          not in the system yet, so there is nothing to pick from. */}
      <Col span={8}>
        <Form.Item name="candidateName" label="Candidate Name" rules={[{ required: true }]}>
          <Input placeholder="Full name as it should appear on the letter" />
        </Form.Item>
      </Col>

      <Col span={8}>
        <Form.Item name="email" label="Email ID" rules={[{ required: true, type: 'email' }]}>
          <Input />
        </Form.Item>
      </Col>

      {/* Always required: the store's minimum wage is the floor under Basic, so
          the structure cannot be worked out without it. Searchable by store code,
          name or state — 589 stores is too many to scroll. */}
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
                  st.hasMinWage
                    ? `MW ₹${Number(st.minWage).toLocaleString('en-IN')}`
                    : 'no minimum wage on file'
                }`}
              </Select.Option>
            ))}
          </Select>
        </Form.Item>
      </Col>

      <Col span={8}>
        <Form.Item label="Department" name="department">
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
        <Form.Item
          label="Job Position"
          name="position"
          rules={[{ required: true, message: 'Please select job position' }]}
        >
          <Select showSearch optionFilterProp="children" placeholder="Select Position">
            {Designation?.map((d) => (
              <Select.Option value={d.designationId} key={d.designationId}>
                {d.designationName}
              </Select.Option>
            ))}
          </Select>
        </Form.Item>
      </Col>

      <Col span={8}>
        <Form.Item label="Location" name="locationName">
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
        <Form.Item name="offerDate" label="Offer Date" rules={[{ required: true }]}>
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
          label="HR Name"
          rules={[
            { required: true, message: 'Please select an HR' },
            () => ({
              validator: (_, value) =>
                value && value !== 'none'
                  ? Promise.resolve()
                  : Promise.reject(new Error('Please select a valid HR')),
            }),
          ]}
        >
          <Select showSearch optionFilterProp="children">
            <Select.Option value="none">Select HR</Select.Option>
            <Select.Option value="Nikhil Chhokra">Nikhil Chhokra</Select.Option>
            <Select.Option value="Narad Sah">Narad Sah</Select.Option>
            <Select.Option value="Abhishek Kumar">Abhishek Kumar</Select.Option>
            <Select.Option value="Khushboo Jha">Khushboo Jha</Select.Option>
            <Select.Option value="Ruchi Dubey">Ruchi Dubey</Select.Option>
            <Select.Option value="Sakshi">Sakshi</Select.Option>
            <Select.Option value="Sadanand">Sadanand</Select.Option>
          </Select>
        </Form.Item>
      </Col>

      {/* Drives the ZONAL HEAD signature on the letter. All four names the
          template holds a signature for are offered here; the Applicant List
          modal only ever exposed Dinesh Prasad, so the other three signatures
          were unreachable from the UI. */}
      <Col span={8}>
        <Form.Item initialValue="none" label="Zonal Head / NSO Head" name="reportingManager">
          <Select showSearch optionFilterProp="children">
            <Select.Option value="none">Select Zonal Head</Select.Option>
            <Select.Option value="Dinesh Prasad">Dinesh Prasad</Select.Option>
            <Select.Option value="Arun Nardia">Arun Nardia</Select.Option>
            <Select.Option value="Mohit Singhal">Mohit Singhal</Select.Option>
            <Select.Option value="Khushal Kumar">Khushal Kumar</Select.Option>
          </Select>
        </Form.Item>
      </Col>

      <Col span={8}>
        <Form.Item initialValue="8 AM to 6 Pm" name="workHours" label="Work Hours" rules={[{ required: true }]}>
          <Input />
        </Form.Item>
      </Col>

      <Col span={8}>
        <Form.Item
          label="Office Type"
          name="officeType"
          rules={[{ required: true, message: 'Office Type is required' }]}
        >
          <Select placeholder="Select office type" allowClear showSearch optionFilterProp="children">
            <Select.Option value="Head Office">Head Office</Select.Option>
            <Select.Option value="DC">DC</Select.Option>
            <Select.Option value="Aquatica">Aquatica</Select.Option>
          </Select>
        </Form.Item>
      </Col>

      {officeType && (
        <Col span={16}>
          <Form.Item
            label="Office Address"
            name="officeAddress"
            rules={[{ required: true, message: 'Office address is required' }]}
          >
            <Select placeholder="Select office address" allowClear showSearch optionFilterProp="children">
              {officeType === 'Head Office' && (
                <Select.Option value="2nd Floor, 13, Sub. Major Laxmi Chand Rd, Maruti Udyog, Sector 18, Gurugram, Sarhol, Haryana-122015">
                  2nd Floor, 13, Sub. Major Laxmi Chand Rd, Maruti Udyog, Sector 18, Gurugram, Sarhol,
                  Haryana-122015
                </Select.Option>
              )}
              {officeType === 'DC' && [
                <Select.Option
                  key="dc-kol"
                  value="DC KOL - DW01 Old DelhiRoad, Serampore, Hooghly, West Bengal,Kolkata 712203"
                >
                  DC KOL - DW01 Old DelhiRoad, Serampore, Hooghly, West Bengal,Kolkata 712203
                </Select.Option>,
                <Select.Option
                  key="dc-frk"
                  value="DC FARRUKHNAGAR - DH24 Warehouse (V2 Retail Ltd), Village Khentawas, Farrukhnagar, District – Gurugram, Haryana – 122506"
                >
                  DC FARRUKHNAGAR - DH24 Warehouse (V2 Retail Ltd), Village Khentawas, Farrukhnagar,
                  District – Gurugram, Haryana – 122506
                </Select.Option>,
              ]}
              {officeType === 'Aquatica' && (
                <Select.Option value="Vishal Water World (P) LTD.">Vishal Water World (P) LTD.</Select.Option>
              )}
            </Select>
          </Form.Item>
        </Col>
      )}
    </Row>
  )

  const salaryTab = (
    <div>
      <Row gutter={16}>
        <Col span={6}>
          <Form.Item
            name="calculateFrom"
            label="Calculate From"
            initialValue="GROSS"
            rules={[{ required: true }]}
          >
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
          <Form.Item
            name="bonusPercent"
            label="Bonus %"
            initialValue={Number((DEFAULT_BONUS_PERCENT * 100).toFixed(4))}
          >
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
            Basic is {(result.meta.basicShare * 100).toFixed(1)}% of wages (gross + bonus ₹
            {money(result.meta.wages)})
          </Tag>
          <Tag color={result.meta.esicApplicable ? 'green' : 'default'}>
            ESIC {result.meta.esicApplicable ? 'applicable' : 'not applicable'}
          </Tag>
          <Tag color="default">In-hand ₹ {money(result.monthly.inHand)} / month</Tag>
          <Tag color="default">Employee PF ₹ {money(result.monthly.pfEmployee)}</Tag>
          {result.meta.epfCapped && <Tag color="orange">EPF capped at ₹3,250</Tag>}
          {result.meta.pfEmployeeCapped && <Tag color="orange">Employee PF capped at ₹3,000</Tag>}
          {result.meta.bonusForcedToStat && (
            <Tag color="blue">Basic ≤ ₹21,000 — bonus forced to Statutory</Tag>
          )}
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
              {selectedStore.stCode} has no minimum wage on file — Basic is a plain 50% of gross,
              with no floor applied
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
          ['Gross Salary', 'Gross Benefits', 'CTC'].includes(record.particulars)
            ? 'highlight-bold-row'
            : ''
        }
      />
    </div>
  )

  if (showTemplate && offerData) {
    return (
      <Card title="Offer Letter">
        <ApplicantOfferLetterTemplate
          offerData={offerData}
          showTemplate={showTemplate}
          setshowTemplate={(v) => {
            setShowTemplate(v)
            if (!v) setOfferData(null)
          }}
        />
      </Card>
    )
  }

  return (
    <Card title="Generate Offer Letter">
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="Salary is derived from the gross or in-hand you enter"
        description="Basic, HRA and Special Allowance are split per the approved salary structure; EPF, ESIC, Bonus and Gratuity follow from Basic. Switch Calculate From to quote an in-hand figure instead."
      />

      <Form form={form} layout="vertical" onFinish={handleFinish}>
        <Tabs
          type="card"
          defaultActiveKey="1"
          items={[
            { key: '1', label: 'Offer Letter Details', children: detailsTab },
            { key: '2', label: 'Salary Structure', children: salaryTab },
          ]}
        />

        <div style={{ marginTop: 24 }}>
          <Button type="primary" htmlType="submit" block loading={loading}>
            Generate Offer Letter
          </Button>
        </div>
      </Form>
    </Card>
  )
}

export default GenerateOfferLetter
