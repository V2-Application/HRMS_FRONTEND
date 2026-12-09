import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Alert,
  Button,
  Card,
  Col,
  Descriptions,
  Drawer,
  Empty,
  Input,
  Popconfirm,
  Row,
  Select,
  Space,
  Spin,
  Table,
  Tag,
  Tooltip,
  Typography,
  Upload,
  message,
} from 'antd'
import {
  CheckCircleFilled,
  CloseCircleFilled,
  DeleteOutlined,
  DownloadOutlined,
  FileExcelOutlined,
  LeftOutlined,
  MinusCircleFilled,
  ReloadOutlined,
  RightOutlined,
  RobotOutlined,
  UploadOutlined,
} from '@ant-design/icons'
import axiosInstance from '../services/axiosInstance'

const { Title, Text } = Typography

// NOC Review: HR uploads an Excel (ecode, employee details, NOC attachment link). Each row's NOC is
// checked by AI against the V2 "NO DUES / CLEARANCE FORM" (ecode, name, department, designation,
// Store Mgr + LP signatures, No Dues rows, stamps) and then confirmed or corrected by HR here.

const STATUS_COLOR = {
  Valid: 'green',
  Incomplete: 'gold',
  Mismatch: 'red',
  'Dues Pending': 'volcano',
  'Wrong Document': 'magenta',
  Unreadable: 'default',
  'AI Error': 'purple',
  'Not checked': 'default',
}

const errText = (e) =>
  e?.response?.data?.message || e?.response?.data?.Message || e?.message || 'Request failed'

const downloadBlob = (data, fallbackName, disposition) => {
  let name = fallbackName
  const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition || '')
  if (m) name = decodeURIComponent(m[1])
  const url = window.URL.createObjectURL(new Blob([data]))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.URL.revokeObjectURL(url)
}

const StatusTag = ({ status }) =>
  status ? (
    <Tag color={STATUS_COLOR[status] || 'default'}>{status}</Tag>
  ) : (
    <Text type="secondary">-</Text>
  )

// small yes / no / not-on-form indicator
const Mark = ({ value }) => {
  if (value === true || value === 'yes' || value === 'match')
    return <CheckCircleFilled style={{ color: '#2e9e5b' }} />
  if (value === false || value === 'no' || value === 'mismatch')
    return <CloseCircleFilled style={{ color: '#d4380d' }} />
  if (value === 'partial') return <MinusCircleFilled style={{ color: '#d48806' }} />
  if (value === 'not_found') return <MinusCircleFilled style={{ color: '#999' }} />
  return <Text type="secondary">-</Text>
}

const MATCH_WORD = { match: 'Match', mismatch: 'Mismatch', not_found: 'Not on form' }

const NocReview = () => {
  const [cfg, setCfg] = useState(null)
  const [batches, setBatches] = useState([])
  const [batchId, setBatchId] = useState(null)
  const [items, setItems] = useState([])
  const [summary, setSummary] = useState([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(50)
  const [statusFilter, setStatusFilter] = useState(null)
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [busy, setBusy] = useState(false)

  // review drawer
  const [current, setCurrent] = useState(null)
  const [fileUrl, setFileUrl] = useState(null)
  const [fileType, setFileType] = useState(null)
  const [fileErr, setFileErr] = useState(null)
  const [fileLoading, setFileLoading] = useState(false)
  const [finalStatus, setFinalStatus] = useState(null)
  const [hrRemarks, setHrRemarks] = useState('')
  const [saving, setSaving] = useState(false)
  const fileUrlRef = useRef(null)

  const batch = useMemo(() => batches.find((b) => b.batchId === batchId), [batches, batchId])

  const loadBatches = useCallback(async () => {
    try {
      const r = await axiosInstance.get('/api/NocReview/batches')
      const list = r.data?.data || []
      setBatches(list)
      setBatchId((prev) =>
        prev && list.some((b) => b.batchId === prev) ? prev : (list[0]?.batchId ?? null),
      )
    } catch (e) {
      message.error(errText(e))
    }
  }, [])

  const loadItems = useCallback(
    async (quiet = false) => {
      if (!batchId) {
        setItems([])
        setSummary([])
        setTotal(0)
        return
      }
      if (!quiet) setLoading(true)
      try {
        const r = await axiosInstance.get(`/api/NocReview/batches/${batchId}/items`, {
          params: {
            status: statusFilter || undefined,
            search: search.trim() || undefined,
            page,
            pageSize,
          },
        })
        setItems(r.data?.items || [])
        setSummary(r.data?.summary || [])
        setTotal(r.data?.totalCount || 0)
      } catch (e) {
        if (!quiet) message.error(errText(e))
      } finally {
        if (!quiet) setLoading(false)
      }
    },
    [batchId, statusFilter, search, page, pageSize],
  )

  useEffect(() => {
    axiosInstance
      .get('/api/NocReview/config')
      .then((r) => setCfg(r.data))
      .catch(() => setCfg({ aiConfigured: false, statuses: [] }))
    loadBatches()
  }, [loadBatches])

  useEffect(() => {
    loadItems()
  }, [loadItems])

  // refresh while the AI is still working on this batch
  useEffect(() => {
    if (!batch?.queued) return undefined
    const t = setInterval(() => {
      loadBatches()
      loadItems(true)
    }, 6000)
    return () => clearInterval(t)
  }, [batch?.queued, loadBatches, loadItems])

  // ------------------------------------------------------------ actions
  const onUpload = async ({ file }) => {
    const fd = new FormData()
    fd.append('file', file)
    setUploading(true)
    try {
      const r = await axiosInstance.post('/api/NocReview/upload?startAi=true', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      const d = r.data
      message.success(d.message || 'Uploaded')
      if (d.notInEmployeeMaster)
        message.warning(`${d.notInEmployeeMaster} ecode(s) not found in the employee master`)
      if (d.noLink) message.warning(`${d.noLink} row(s) have no attachment link`)
      await loadBatches()
      setBatchId(d.batchId)
      setStatusFilter(null)
      setPage(1)
    } catch (e) {
      message.error(errText(e))
    } finally {
      setUploading(false)
    }
  }

  const downloadTemplate = async () => {
    try {
      const r = await axiosInstance.get('/api/NocReview/template', { responseType: 'blob' })
      downloadBlob(r.data, 'NOC_Review_Template.xlsx', r.headers?.['content-disposition'])
    } catch (e) {
      message.error(errText(e))
    }
  }

  const run = async (scope) => {
    setBusy(true)
    try {
      const r = await axiosInstance.post(`/api/NocReview/batches/${batchId}/run`, null, {
        params: { scope },
      })
      message.success(r.data?.message)
      await loadBatches()
      loadItems(true)
    } catch (e) {
      message.error(errText(e))
    } finally {
      setBusy(false)
    }
  }

  const acceptAi = async () => {
    setBusy(true)
    try {
      const r = await axiosInstance.post(`/api/NocReview/batches/${batchId}/accept-ai`)
      message.success(r.data?.message)
      await loadBatches()
      loadItems(true)
    } catch (e) {
      message.error(errText(e))
    } finally {
      setBusy(false)
    }
  }

  const exportReport = async () => {
    setBusy(true)
    try {
      const r = await axiosInstance.get(`/api/NocReview/batches/${batchId}/export`, {
        responseType: 'blob',
      })
      downloadBlob(r.data, 'NOC_Review_Report.xlsx', r.headers?.['content-disposition'])
    } catch (e) {
      message.error(errText(e))
    } finally {
      setBusy(false)
    }
  }

  const deleteBatch = async () => {
    try {
      await axiosInstance.delete(`/api/NocReview/batches/${batchId}`)
      message.success('Batch removed')
      setBatchId(null)
      loadBatches()
    } catch (e) {
      message.error(errText(e))
    }
  }

  // ------------------------------------------------------------ review drawer
  const openReview = async (row) => {
    setCurrent(row)
    setFinalStatus(row.finalStatus || row.aiStatus || null)
    setHrRemarks(row.hrRemarks || '')
    setFileErr(null)
    setFileType(null)
    if (fileUrlRef.current) URL.revokeObjectURL(fileUrlRef.current)
    fileUrlRef.current = null
    setFileUrl(null)
    if (!row.attachmentUrl) {
      setFileErr('No attachment link in the sheet.')
      return
    }
    setFileLoading(true)
    try {
      const r = await axiosInstance.get(`/api/NocReview/items/${row.itemId}/file`, {
        responseType: 'blob',
      })
      const url = URL.createObjectURL(r.data)
      fileUrlRef.current = url
      setFileUrl(url)
      setFileType(r.data.type)
    } catch (e) {
      let msg = errText(e)
      try {
        const t = await e?.response?.data?.text?.()
        if (t) msg = JSON.parse(t).message || msg
      } catch {
        /* keep msg */
      }
      setFileErr(msg)
    } finally {
      setFileLoading(false)
    }
  }

  const closeReview = () => {
    setCurrent(null)
    if (fileUrlRef.current) URL.revokeObjectURL(fileUrlRef.current)
    fileUrlRef.current = null
    setFileUrl(null)
  }

  const idx = current ? items.findIndex((i) => i.itemId === current.itemId) : -1
  const go = (d) => {
    const next = items[idx + d]
    if (next) openReview(next)
  }

  const save = async (andNext) => {
    if (!finalStatus) return message.warning('Choose the final status')
    setSaving(true)
    try {
      await axiosInstance.put(`/api/NocReview/items/${current.itemId}/confirm`, {
        finalStatus,
        hrRemarks,
      })
      message.success('Saved')
      const updated = { ...current, finalStatus, hrRemarks, effectiveStatus: finalStatus }
      setItems((list) => list.map((i) => (i.itemId === current.itemId ? updated : i)))
      loadBatches()
      if (andNext && items[idx + 1]) openReview(items[idx + 1])
      else setCurrent(updated)
    } catch (e) {
      message.error(errText(e))
    } finally {
      setSaving(false)
    }
  }

  const rerunOne = async () => {
    try {
      const r = await axiosInstance.post(`/api/NocReview/items/${current.itemId}/rerun`)
      message.success(r.data?.message)
      loadBatches()
      loadItems(true)
      closeReview()
    } catch (e) {
      message.error(errText(e))
    }
  }

  // ------------------------------------------------------------ table
  const columns = [
    { title: '#', dataIndex: 'rowNo', width: 55 },
    { title: 'Ecode', dataIndex: 'ecode', width: 90 },
    { title: 'Name', dataIndex: 'employeeName', width: 170, ellipsis: true },
    { title: 'Department', dataIndex: 'department', width: 150, ellipsis: true },
    { title: 'Designation', dataIndex: 'designation', width: 110, ellipsis: true },
    { title: 'Store', dataIndex: 'storeCode', width: 70 },
    {
      title: 'AI Result',
      width: 130,
      render: (_, r) =>
        r.aiState === 'Done' ? (
          <StatusTag status={r.aiStatus} />
        ) : r.aiState === 'Error' ? (
          <Tooltip title={r.aiError}>
            <Tag color="purple">AI Error</Tag>
          </Tooltip>
        ) : r.aiState === 'Queued' ? (
          <Tag icon={<Spin size="small" style={{ marginRight: 6 }} />}>Checking</Tag>
        ) : (
          <Tag>Not checked</Tag>
        ),
    },
    {
      title: 'Final (HR)',
      width: 120,
      render: (_, r) =>
        r.finalStatus ? (
          <StatusTag status={r.finalStatus} />
        ) : (
          <Text type="secondary">Unconfirmed</Text>
        ),
    },
    {
      title: <Tooltip title="Ecode / Name / Department / Designation on the form">Details</Tooltip>,
      width: 105,
      render: (_, r) =>
        r.aiState === 'Done' ? (
          <Space size={4}>
            <Tooltip title={`Ecode: ${MATCH_WORD[r.ecodeMatch] || '-'}`}>
              <span>
                <Mark value={r.ecodeMatch} />
              </span>
            </Tooltip>
            <Tooltip title={`Name: ${MATCH_WORD[r.nameMatch] || '-'}`}>
              <span>
                <Mark value={r.nameMatch} />
              </span>
            </Tooltip>
            <Tooltip title={`Department: ${MATCH_WORD[r.departmentMatch] || '-'}`}>
              <span>
                <Mark value={r.departmentMatch} />
              </span>
            </Tooltip>
            <Tooltip title={`Designation: ${MATCH_WORD[r.designationMatch] || '-'}`}>
              <span>
                <Mark value={r.designationMatch} />
              </span>
            </Tooltip>
          </Space>
        ) : null,
    },
    {
      title: <Tooltip title="Store Mgr sign / LP sign / No Dues / Stamp">Sign · Stamp</Tooltip>,
      width: 115,
      render: (_, r) =>
        r.aiState === 'Done' ? (
          <Space size={4}>
            <Tooltip title="Store Manager signed">
              <span>
                <Mark value={r.storeMgrSigned} />
              </span>
            </Tooltip>
            <Tooltip title="LP / Area LP signed">
              <span>
                <Mark value={r.lpSigned} />
              </span>
            </Tooltip>
            <Tooltip title={`No Dues in all rows: ${r.noDuesAllRows || '-'}`}>
              <span>
                <Mark value={r.noDuesAllRows} />
              </span>
            </Tooltip>
            <Tooltip title={`Stamps: ${r.stampCount ?? 0}`}>
              <span>
                <Mark value={r.stampPresent} />
              </span>
            </Tooltip>
          </Space>
        ) : null,
    },
    { title: 'Remarks', render: (_, r) => r.hrRemarks || r.aiRemarks || r.aiError, ellipsis: true },
    {
      title: '',
      width: 90,
      fixed: 'right',
      render: (_, r) => (
        <Button size="small" type="primary" ghost onClick={() => openReview(r)}>
          Review
        </Button>
      ),
    },
  ]

  const summaryOrder = [
    'Valid',
    'Incomplete',
    'Mismatch',
    'Dues Pending',
    'Wrong Document',
    'Unreadable',
    'AI Error',
    'Not checked',
  ]
  const sortedSummary = [...summary].sort(
    (a, b) => summaryOrder.indexOf(a.s) - summaryOrder.indexOf(b.s),
  )
  const filterFor = (s) => (s === 'AI Error' ? 'Error' : s === 'Not checked' ? 'Pending' : s)

  return (
    <div style={{ width: '100%' }}>
      <Title level={3} style={{ marginTop: 8 }}>
        NOC Review
      </Title>

      {cfg && !cfg.aiConfigured && (
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          message="AI review is not configured on this server"
          description="Uploads still work and every NOC can be reviewed by hand. Ask IT to add the Gemini API key (NocReview:GeminiApiKey) to enable the automatic check."
        />
      )}

      <Card size="small" style={{ marginBottom: 12 }}>
        <Row gutter={[12, 12]} align="middle">
          <Col flex="auto">
            <Space wrap>
              <Upload
                accept=".xlsx"
                showUploadList={false}
                customRequest={onUpload}
                disabled={uploading}
              >
                <Button type="primary" icon={<UploadOutlined />} loading={uploading}>
                  Upload NOC sheet
                </Button>
              </Upload>
              <Button icon={<FileExcelOutlined />} onClick={downloadTemplate}>
                Template
              </Button>
              <Text type="secondary">
                Columns: Employee Code, Employee Name, Department, Designation, Store Code, Date of
                Leaving, Attachment Link
              </Text>
            </Space>
          </Col>
          {cfg?.aiConfigured && (
            <Col>
              <Tag icon={<RobotOutlined />} color="blue">
                AI check on
              </Tag>
            </Col>
          )}
        </Row>
      </Card>

      <Card size="small">
        {batches.length === 0 ? (
          <Empty description="No NOC sheets uploaded yet" />
        ) : (
          <>
            <Row gutter={[12, 12]} align="middle" style={{ marginBottom: 12 }}>
              <Col flex="360px">
                <Select
                  style={{ width: '100%' }}
                  value={batchId}
                  onChange={(v) => {
                    setBatchId(v)
                    setPage(1)
                    setStatusFilter(null)
                  }}
                  options={batches.map((b) => ({
                    value: b.batchId,
                    label: `#${b.batchId} · ${b.fileName} · ${b.totalRows} rows · ${new Date(b.uploadedOn + 'Z').toLocaleDateString('en-IN')}`,
                  }))}
                />
              </Col>
              <Col flex="auto">
                <Space wrap>
                  {batch && (
                    <Text type="secondary">
                      AI checked {batch.aiDone}/{batch.totalRows}
                      {batch.queued ? ` · ${batch.queued} in progress` : ''}
                      {batch.aiErrors ? ` · ${batch.aiErrors} errors` : ''} · HR confirmed{' '}
                      {batch.confirmed}
                    </Text>
                  )}
                </Space>
              </Col>
              <Col>
                <Space wrap>
                  <Tooltip title="Check rows not yet checked, and rows whose check failed">
                    <Button
                      icon={<RobotOutlined />}
                      onClick={() => run('pending')}
                      loading={busy}
                      disabled={!cfg?.aiConfigured}
                    >
                      Run AI
                    </Button>
                  </Tooltip>
                  <Popconfirm
                    title="Check every row of this batch again with AI?"
                    onConfirm={() => run('all')}
                  >
                    <Button icon={<ReloadOutlined />} disabled={!cfg?.aiConfigured || busy}>
                      Re-check all
                    </Button>
                  </Popconfirm>
                  <Popconfirm
                    title="Confirm the AI result as final for every row HR has not confirmed yet?"
                    onConfirm={acceptAi}
                  >
                    <Button icon={<CheckCircleFilled />} disabled={busy}>
                      Accept AI results
                    </Button>
                  </Popconfirm>
                  <Button
                    type="primary"
                    icon={<DownloadOutlined />}
                    onClick={exportReport}
                    loading={busy}
                  >
                    Report
                  </Button>
                  <Popconfirm title="Remove this batch from the list?" onConfirm={deleteBatch}>
                    <Button danger icon={<DeleteOutlined />} />
                  </Popconfirm>
                </Space>
              </Col>
            </Row>

            <Space wrap style={{ marginBottom: 12 }}>
              <Tag.CheckableTag
                checked={!statusFilter}
                onChange={() => {
                  setStatusFilter(null)
                  setPage(1)
                }}
              >
                All ({summary.reduce((s, x) => s + x.n, 0)})
              </Tag.CheckableTag>
              {sortedSummary.map((x) => (
                <Tag.CheckableTag
                  key={x.s}
                  checked={statusFilter === filterFor(x.s)}
                  onChange={() => {
                    setStatusFilter(filterFor(x.s))
                    setPage(1)
                  }}
                >
                  <span style={{ color: statusFilter === filterFor(x.s) ? undefined : undefined }}>
                    {x.s} ({x.n})
                  </span>
                </Tag.CheckableTag>
              ))}
              <Tag.CheckableTag
                checked={statusFilter === 'Unconfirmed'}
                onChange={() => {
                  setStatusFilter('Unconfirmed')
                  setPage(1)
                }}
              >
                Awaiting HR
              </Tag.CheckableTag>
              <Input.Search
                allowClear
                placeholder="Ecode / name"
                style={{ width: 220 }}
                onSearch={(v) => {
                  setSearch(v)
                  setPage(1)
                }}
              />
            </Space>

            <Table
              size="small"
              rowKey="itemId"
              loading={loading}
              columns={columns}
              dataSource={items}
              scroll={{ x: 1300 }}
              onRow={(r) => ({ onDoubleClick: () => openReview(r) })}
              pagination={{
                current: page,
                pageSize,
                total,
                showSizeChanger: true,
                pageSizeOptions: [20, 50, 100, 200],
                onChange: (p, s) => {
                  setPage(p)
                  setPageSize(s)
                },
                showTotal: (t) => `${t} rows`,
              }}
            />
          </>
        )}
      </Card>

      <Drawer
        open={!!current}
        onClose={closeReview}
        width="92%"
        title={current ? `${current.ecode} · ${current.employeeName || ''}` : ''}
        extra={
          <Space>
            <Button icon={<LeftOutlined />} disabled={idx <= 0} onClick={() => go(-1)}>
              Prev
            </Button>
            <Button disabled={idx < 0 || idx >= items.length - 1} onClick={() => go(1)}>
              Next <RightOutlined />
            </Button>
          </Space>
        }
      >
        {current && (
          <Row gutter={16} style={{ height: '100%' }}>
            <Col xs={24} lg={13} style={{ minHeight: 400 }}>
              <div
                style={{
                  border: '1px solid #e5e5e5',
                  borderRadius: 6,
                  height: 'calc(100vh - 140px)',
                  overflow: 'auto',
                  display: 'flex',
                  alignItems: fileUrl && !fileType?.includes('pdf') ? 'flex-start' : 'center',
                  justifyContent: 'center',
                  background: '#fafafa',
                }}
              >
                {fileLoading ? (
                  <Spin />
                ) : fileErr ? (
                  <Alert type="error" showIcon message={fileErr} />
                ) : fileUrl && fileType?.includes('pdf') ? (
                  <iframe
                    title="NOC"
                    src={fileUrl}
                    style={{ width: '100%', height: '100%', border: 0 }}
                  />
                ) : fileUrl ? (
                  <a href={fileUrl} target="_blank" rel="noreferrer">
                    <img src={fileUrl} alt="NOC" style={{ maxWidth: '100%' }} />
                  </a>
                ) : null}
              </div>
            </Col>

            <Col xs={24} lg={11}>
              <Space direction="vertical" style={{ width: '100%' }} size={12}>
                <Space wrap>
                  <Text strong>AI result:</Text>
                  {current.aiState === 'Done' ? (
                    <StatusTag status={current.aiStatus} />
                  ) : current.aiState === 'Error' ? (
                    <Tag color="purple">AI Error</Tag>
                  ) : (
                    <Tag>{current.aiState === 'Queued' ? 'Checking' : 'Not checked'}</Tag>
                  )}
                  {cfg?.aiConfigured && (
                    <Button size="small" icon={<ReloadOutlined />} onClick={rerunOne}>
                      Re-check with AI
                    </Button>
                  )}
                </Space>
                {(current.aiRemarks || current.aiError) && (
                  <Alert
                    type={
                      current.aiState === 'Error'
                        ? 'error'
                        : current.aiStatus === 'Valid'
                          ? 'success'
                          : 'warning'
                    }
                    message={current.aiRemarks || current.aiError}
                  />
                )}

                <Descriptions
                  size="small"
                  bordered
                  column={1}
                  title="Expected vs written on the form"
                  labelStyle={{ width: 120 }}
                >
                  {[
                    ['Ecode', current.ecode, current.extractedEcode, current.ecodeMatch],
                    ['Name', current.employeeName, current.extractedName, current.nameMatch],
                    [
                      'Department',
                      current.department,
                      current.extractedDept,
                      current.departmentMatch,
                    ],
                    [
                      'Designation',
                      current.designation,
                      current.extractedDesg,
                      current.designationMatch,
                    ],
                    [
                      'Date of leaving',
                      current.dateOfLeaving
                        ? new Date(current.dateOfLeaving).toLocaleDateString('en-IN')
                        : '',
                      current.extractedRelieving || current.extractedLastWorking,
                      current.dolMatch,
                    ],
                  ].map(([label, exp, got, m]) => (
                    <Descriptions.Item key={label} label={label}>
                      <Space direction="vertical" size={0}>
                        <span>
                          <Text type="secondary">Sheet: </Text>
                          {exp || '-'}
                        </span>
                        <span>
                          <Text type="secondary">Form: </Text>
                          {got || '-'} <Mark value={m} />{' '}
                          {m ? <Text type="secondary">({MATCH_WORD[m] || m})</Text> : null}
                        </span>
                      </Space>
                    </Descriptions.Item>
                  ))}
                </Descriptions>

                <Descriptions size="small" bordered column={2} title="Sign-off, stamps, handover">
                  <Descriptions.Item label="Store Mgr signed">
                    <Mark value={current.storeMgrSigned} />
                  </Descriptions.Item>
                  <Descriptions.Item label="LP signed">
                    <Mark value={current.lpSigned} />
                  </Descriptions.Item>
                  <Descriptions.Item label="Accounts signed">
                    <Mark value={current.accountsSigned} />
                  </Descriptions.Item>
                  <Descriptions.Item label="LOBM signed">
                    <Mark value={current.lobmSigned} />
                  </Descriptions.Item>
                  <Descriptions.Item label="No Dues (all rows)">
                    <Mark value={current.noDuesAllRows} /> {current.noDuesAllRows}
                  </Descriptions.Item>
                  <Descriptions.Item label="Dues pending">
                    {current.duesPending == null ? (
                      '-'
                    ) : current.duesPending ? (
                      <Tag color="volcano">Yes</Tag>
                    ) : (
                      'No'
                    )}
                  </Descriptions.Item>
                  <Descriptions.Item label="Store stamp">
                    <Mark value={current.storeStampPresent} />
                  </Descriptions.Item>
                  <Descriptions.Item label="LP stamp">
                    <Mark value={current.lpStampPresent} />
                  </Descriptions.Item>
                  <Descriptions.Item label="Handover filled">
                    <Mark value={current.handoverFilled} />
                  </Descriptions.Item>
                  <Descriptions.Item label="Signatures / stamps">
                    {current.signatureCount ?? '-'} / {current.stampCount ?? '-'}
                  </Descriptions.Item>
                </Descriptions>

                <Card size="small" title="HR decision">
                  <Space direction="vertical" style={{ width: '100%' }}>
                    <Select
                      style={{ width: '100%' }}
                      placeholder="Final status"
                      value={finalStatus}
                      onChange={setFinalStatus}
                      options={(cfg?.statuses?.length
                        ? cfg.statuses
                        : Object.keys(STATUS_COLOR).slice(0, 6)
                      ).map((s) => ({
                        value: s,
                        label: <StatusTag status={s} />,
                      }))}
                    />
                    <Input.TextArea
                      rows={2}
                      maxLength={1000}
                      placeholder="HR remarks (optional)"
                      value={hrRemarks}
                      onChange={(e) => setHrRemarks(e.target.value)}
                    />
                    <Space>
                      <Button type="primary" loading={saving} onClick={() => save(true)}>
                        Save & next
                      </Button>
                      <Button loading={saving} onClick={() => save(false)}>
                        Save
                      </Button>
                      {current.finalStatus && (
                        <Text type="secondary">
                          Confirmed: <StatusTag status={current.finalStatus} />
                        </Text>
                      )}
                    </Space>
                  </Space>
                </Card>
              </Space>
            </Col>
          </Row>
        )}
      </Drawer>
    </div>
  )
}

export default NocReview
