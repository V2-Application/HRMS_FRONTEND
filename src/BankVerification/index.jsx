import React, { useEffect, useState } from 'react'
import {
  Alert,
  Button,
  Card,
  Col,
  Descriptions,
  Divider,
  Form,
  Input,
  Radio,
  Row,
  Space,
  Tag,
  Typography,
  message,
} from 'antd'
import { BankOutlined, CheckCircleOutlined, SearchOutlined, UserOutlined } from '@ant-design/icons'
import axiosInstance from '../services/axiosInstance'

const { Title, Text } = Typography

// Bank Verification (Sandbox.co.in). Nothing is sent to the bank API until the user presses
// "Check Bank Details" or "Check IFSC" -- there is no automatic check.
const BankVerification = () => {
  const [form] = Form.useForm()
  const [cfg, setCfg] = useState(null)
  const [loadingEmp, setLoadingEmp] = useState(false)
  const [checking, setChecking] = useState(false)
  const [checkingIfsc, setCheckingIfsc] = useState(false)
  const [employee, setEmployee] = useState(null)
  const [result, setResult] = useState(null)
  const [ifscResult, setIfscResult] = useState(null)
  const environment = Form.useWatch('environment', form) || 'test'
  const method = Form.useWatch('method', form) || 'pennyless'

  useEffect(() => {
    axiosInstance
      .get('/api/BankVerification/config')
      .then((r) => setCfg(r.data))
      .catch(() => setCfg({ test: false, live: false, allowed: false }))
  }, [])

  const errText = (e) => e?.response?.data?.message || e?.response?.data?.Message || e?.message || 'Request failed'

  const loadEmployee = async () => {
    const ecode = (form.getFieldValue('ecode') || '').trim()
    if (!ecode) return message.warning('Enter an Ecode first')
    setLoadingEmp(true)
    setEmployee(null)
    try {
      const r = await axiosInstance.get(`/api/BankVerification/employee/${encodeURIComponent(ecode)}`)
      const e = r.data?.data
      setEmployee(e)
      form.setFieldsValue({
        accountNumber: (e?.accountNumber || '').trim(),
        ifsc: (e?.ifsc || '').trim().toUpperCase(),
        name: (e?.name || '').replace(/\s+/g, ' ').trim(),
        mobile: /^[6-9]\d{9}$/.test((e?.mobile || '').trim()) ? e.mobile.trim() : '',
      })
      setResult(null)
      setIfscResult(null)
      message.success(`Loaded bank details of ${e?.ecode}`)
    } catch (e) {
      message.error(errText(e))
    } finally {
      setLoadingEmp(false)
    }
  }

  const checkBank = async () => {
    let v
    try {
      v = await form.validateFields(['ifsc', 'accountNumber', 'name', 'mobile'])
    } catch {
      return
    }
    setChecking(true)
    setResult(null)
    try {
      const r = await axiosInstance.post('/api/BankVerification/verify', {
        ifsc: v.ifsc,
        accountNumber: v.accountNumber,
        name: v.name,
        mobile: v.mobile,
        method,
        environment,
      })
      setResult(r.data)
    } catch (e) {
      setResult({ status: false, message: errText(e) })
    } finally {
      setChecking(false)
    }
  }

  const checkIfsc = async () => {
    let v
    try {
      v = await form.validateFields(['ifsc'])
    } catch {
      return
    }
    setCheckingIfsc(true)
    setIfscResult(null)
    try {
      const r = await axiosInstance.get(
        `/api/BankVerification/ifsc/${encodeURIComponent(v.ifsc.trim())}?environment=${environment}`,
      )
      setIfscResult(r.data)
    } catch (e) {
      setIfscResult({ status: false, message: errText(e) })
    } finally {
      setCheckingIfsc(false)
    }
  }

  const nameMatch = () => {
    const a = (form.getFieldValue('name') || '').toUpperCase().replace(/[^A-Z]/g, '')
    const b = (result?.nameAtBank || '').toUpperCase().replace(/[^A-Z]/g, '')
    if (!a || !b) return null
    return a === b ? 'match' : b.includes(a) || a.includes(b) ? 'partial' : 'nomatch'
  }

  const ifscData = ifscResult?.data
  const nm = result?.accountExists ? nameMatch() : null

  return (
    <Card>
      <Title level={4} style={{ marginTop: 0 }}>
        <BankOutlined /> Bank Verification
      </Title>
      <Text type="secondary">
        Check an account number + IFSC with the bank. The check runs only when you press the button.
      </Text>

      {cfg && !cfg.allowed && (
        <Alert style={{ marginTop: 16 }} type="error" showIcon message="Only the IT Superadmin role can use bank verification." />
      )}
      {cfg && cfg.allowed && !cfg.test && !cfg.live && (
        <Alert style={{ marginTop: 16 }} type="warning" showIcon message="Bank verification keys are not configured on this server." />
      )}

      <Form
        form={form}
        layout="vertical"
        style={{ marginTop: 16 }}
        initialValues={{ environment: 'test', method: 'pennyless' }}
      >
        <Row gutter={16}>
          <Col xs={24} md={12}>
            <Form.Item label="Environment" name="environment">
              <Radio.Group>
                <Radio.Button value="test" disabled={cfg && !cfg.test}>
                  Test (mock data, free)
                </Radio.Button>
                <Radio.Button value="live" disabled={cfg && !cfg.live}>
                  Live (real bank, charged)
                </Radio.Button>
              </Radio.Group>
            </Form.Item>
          </Col>
          <Col xs={24} md={12}>
            <Form.Item label="Check type" name="method">
              <Radio.Group>
                <Radio.Button value="pennyless">Penny-less (no money)</Radio.Button>
                <Radio.Button value="pennydrop">Penny-drop (deposits ₹1)</Radio.Button>
              </Radio.Group>
            </Form.Item>
          </Col>
        </Row>

        {environment === 'live' && (
          <Alert
            style={{ marginBottom: 16 }}
            type="warning"
            showIcon
            message={
              method === 'pennydrop'
                ? 'Live penny-drop sends ₹1 to the account and is charged per check.'
                : 'Live checks hit the real bank and are charged per check.'
            }
          />
        )}

        <Divider orientation="left" plain>
          Load from employee master (optional)
        </Divider>
        <Row gutter={16} align="bottom">
          <Col xs={24} md={8}>
            <Form.Item label="Ecode" name="ecode">
              <Input placeholder="e.g. V12345" prefix={<UserOutlined />} onPressEnter={loadEmployee} allowClear />
            </Form.Item>
          </Col>
          <Col xs={24} md={8}>
            <Form.Item>
              <Button onClick={loadEmployee} loading={loadingEmp} icon={<SearchOutlined />}>
                Load Bank Details
              </Button>
            </Form.Item>
          </Col>
        </Row>
        {employee && (
          <Alert
            style={{ marginBottom: 16 }}
            type="info"
            message={
              <span>
                {employee.ecode} — {employee.name}{' '}
                {employee.isActive ? <Tag color="green">Active</Tag> : <Tag color="red">Inactive</Tag>}
                {employee.bankName ? ` · Bank on master: ${employee.bankName}` : ''}
              </span>
            }
          />
        )}

        <Divider orientation="left" plain>
          Bank details to check
        </Divider>
        <Row gutter={16}>
          <Col xs={24} md={12}>
            <Form.Item
              label="Account Number"
              name="accountNumber"
              rules={[
                { required: true, message: 'Account number is required' },
                { pattern: /^[A-Za-z0-9\s]{1,40}$/, message: 'Letters/digits only, max 40' },
              ]}
            >
              <Input placeholder="Account number" allowClear />
            </Form.Item>
          </Col>
          <Col xs={24} md={12}>
            <Form.Item
              label="IFSC"
              name="ifsc"
              normalize={(v) => (v || '').toUpperCase().trim()}
              rules={[
                { required: true, message: 'IFSC is required' },
                { pattern: /^[A-Z]{4}[A-Z0-9]{7}$/, message: '11 characters, e.g. HDFC0001234' },
              ]}
            >
              <Input placeholder="e.g. HDFC0001234" maxLength={11} allowClear />
            </Form.Item>
          </Col>
          <Col xs={24} md={12}>
            <Form.Item label="Account holder name (optional)" name="name" rules={[{ max: 100 }]}>
              <Input placeholder="Name to compare with the bank" allowClear />
            </Form.Item>
          </Col>
          <Col xs={24} md={12}>
            <Form.Item
              label="Mobile (optional)"
              name="mobile"
              rules={[{ pattern: /^[6-9]\d{9}$/, message: '10-digit mobile starting 6-9' }]}
            >
              <Input placeholder="10-digit mobile" maxLength={10} allowClear />
            </Form.Item>
          </Col>
        </Row>

        <Space wrap>
          <Button
            type="primary"
            icon={<CheckCircleOutlined />}
            onClick={checkBank}
            loading={checking}
            disabled={cfg && !cfg.allowed}
          >
            Check Bank Details
          </Button>
          <Button icon={<BankOutlined />} onClick={checkIfsc} loading={checkingIfsc} disabled={cfg && !cfg.allowed}>
            Check IFSC
          </Button>
        </Space>
      </Form>

      {result && (
        <Card size="small" style={{ marginTop: 20 }} title="Bank check result">
          {result.accountExists === true && <Alert type="success" showIcon message="Account exists" style={{ marginBottom: 12 }} />}
          {result.accountExists === false && <Alert type="error" showIcon message="Account not found / invalid" style={{ marginBottom: 12 }} />}
          {result.accountExists == null && (
            <Alert type={result.status ? 'info' : 'error'} showIcon message={result.message || 'No result'} style={{ marginBottom: 12 }} />
          )}
          <Descriptions bordered size="small" column={1}>
            <Descriptions.Item label="Name at bank">
              {result.nameAtBank || '—'}{' '}
              {nm === 'match' && <Tag color="green">Name matches</Tag>}
              {nm === 'partial' && <Tag color="orange">Partial match</Tag>}
              {nm === 'nomatch' && <Tag color="red">Name differs</Tag>}
            </Descriptions.Item>
            <Descriptions.Item label="Message">{result.message || '—'}</Descriptions.Item>
            {result.method === 'pennydrop' && <Descriptions.Item label="UTR">{result.utr || '—'}</Descriptions.Item>}
            {result.method === 'pennydrop' && (
              <Descriptions.Item label="Amount deposited">{result.amountDeposited ? `₹${result.amountDeposited}` : '—'}</Descriptions.Item>
            )}
            <Descriptions.Item label="Checked with">
              {result.environment === 'live' ? <Tag color="red">LIVE</Tag> : <Tag>TEST</Tag>}
              {result.method === 'pennydrop' ? 'Penny-drop' : 'Penny-less'}
              {result.httpStatus ? ` · HTTP ${result.httpStatus}` : ''}
            </Descriptions.Item>
          </Descriptions>
        </Card>
      )}

      {ifscResult && (
        <Card size="small" style={{ marginTop: 20 }} title="IFSC result">
          {!ifscResult.status || !ifscData || typeof ifscData !== 'object' ? (
            <Alert type="error" showIcon message={ifscResult.message || 'IFSC not found'} />
          ) : (
            <Descriptions bordered size="small" column={{ xs: 1, md: 2 }}>
              <Descriptions.Item label="Bank">{ifscData.BANK || '—'}</Descriptions.Item>
              <Descriptions.Item label="Branch">{ifscData.BRANCH || '—'}</Descriptions.Item>
              <Descriptions.Item label="City">{ifscData.CITY || '—'}</Descriptions.Item>
              <Descriptions.Item label="State">{ifscData.STATE || '—'}</Descriptions.Item>
              <Descriptions.Item label="Address" span={2}>
                {ifscData.ADDRESS || '—'}
              </Descriptions.Item>
              <Descriptions.Item label="Supports" span={2}>
                {['NEFT', 'IMPS', 'RTGS', 'UPI'].map((k) => (
                  <Tag key={k} color={ifscData[k] ? 'green' : 'default'}>
                    {k} {ifscData[k] ? '✓' : '✗'}
                  </Tag>
                ))}
              </Descriptions.Item>
            </Descriptions>
          )}
        </Card>
      )}
    </Card>
  )
}

export default BankVerification
