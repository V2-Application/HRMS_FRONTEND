import React, { useEffect, useMemo, useState } from 'react'
import {
  Card,
  Table,
  Input,
  Button,
  DatePicker,
  Space,
  Typography,
  message,
  Tag,
  Tooltip,
  Result,
} from 'antd'
import { useSelector } from 'react-redux'
import { ReloadOutlined, DownloadOutlined } from '@ant-design/icons'
import dayjs from 'dayjs'
import * as XLSX from 'xlsx'
import { getRbacChangeHistory } from '../../services/Services'

const { Title, Text } = Typography
const { RangePicker } = DatePicker
const { Search } = Input

const fmtDateTime = (v) => (v ? dayjs(v).format('DD-MMM-YY HH:mm:ss') : '-')

// IsChecked is a bit: true = permission granted, false = revoked, null = no row.
const perm = (v) => {
  if (v === true) return <Tag color="green">Granted</Tag>
  if (v === false) return <Tag color="red">Revoked</Tag>
  return <Tag>—</Tag>
}

// APP       -> saved in the RBAC panel by a logged-in user
// APP-ANON  -> saved through the API with no user identity: should never happen
// DB-DIRECT -> changed outside the app (SSMS, a script, another program)
const SOURCE_TAG = {
  APP: { color: 'blue', tip: 'Saved in the RBAC panel by a logged-in user' },
  'APP-ANON': {
    color: 'volcano',
    tip: 'Saved through the API with NO user identity — investigate',
  },
  'DB-DIRECT': { color: 'gold', tip: 'Changed directly in the database, not through the app' },
}

// Matches ChangeHistoryRoles in RBACController (the API enforces it too).
const ALLOWED_ROLES = ['IT Superadmin']

const RbacChangeHistory = () => {
  const { role } = useSelector((state) => state?.auth?.data || {})
  const allowed = ALLOWED_ROLES.includes(role)
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(false)
  const [changedBy, setChangedBy] = useState('')
  const [range, setRange] = useState([dayjs().subtract(30, 'day'), dayjs()])

  const filters = useMemo(
    () => ({
      changedBy: changedBy.trim(),
      fromDate: range?.[0] ? range[0].format('YYYY-MM-DD') : '',
      toDate: range?.[1] ? range[1].format('YYYY-MM-DD') : '',
    }),
    [changedBy, range],
  )

  const fetchData = async () => {
    setLoading(true)
    try {
      const res = await getRbacChangeHistory(filters)
      if (res?.status === false) message.error(res?.message || 'Failed to load RBAC history.')
      setRows(Array.isArray(res?.data) ? res.data : [])
    } catch (e) {
      console.error('Failed to load RBAC change history:', e)
      message.error(
        e?.response?.status === 403
          ? 'You do not have access to the RBAC change history.'
          : 'Failed to load RBAC change history.',
      )
      setRows([])
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (!allowed) return
    fetchData()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters.changedBy, filters.fromDate, filters.toDate])

  // Column filters are built from the rows on screen, so they only ever offer
  // values that actually occur in the result.
  const distinct = (key) =>
    [...new Set(rows.map((r) => r[key]).filter((v) => v !== null && v !== undefined && v !== ''))]
      .sort()
      .map((v) => ({ text: String(v), value: v }))

  const columns = [
    {
      title: 'Date & Time',
      dataIndex: 'ChangedOn',
      key: 'ChangedOn',
      width: 170,
      fixed: 'left',
      render: fmtDateTime,
      sorter: (a, b) => dayjs(a.ChangedOn).valueOf() - dayjs(b.ChangedOn).valueOf(),
      defaultSortOrder: 'descend',
    },
    {
      title: 'Changed By',
      key: 'by',
      width: 150,
      render: (_t, r) =>
        r.ChangedByEcode || r.ChangedByEmployeeId ? (
          <div>
            <div>{r.ChangedByEcode || '-'}</div>
            <Text type="secondary" style={{ fontSize: 12 }}>
              ID: {r.ChangedByEmployeeId ?? '-'}
            </Text>
          </div>
        ) : (
          <Tooltip title={`SQL login: ${r.ChangedBySql || '-'}`}>
            <Text type="secondary">{r.ChangedBySql || '-'}</Text>
          </Tooltip>
        ),
    },
    {
      title: 'IP Address',
      dataIndex: 'IpAddress',
      key: 'IpAddress',
      width: 140,
      render: (v) => v || '-',
    },
    {
      title: 'Role',
      dataIndex: 'RoleName',
      key: 'RoleName',
      width: 140,
      filters: distinct('RoleName'),
      onFilter: (v, r) => r.RoleName === v,
    },
    {
      title: 'Level',
      dataIndex: 'NodeType',
      key: 'NodeType',
      width: 110,
      filters: distinct('NodeType'),
      onFilter: (v, r) => r.NodeType === v,
    },
    {
      title: 'Permission',
      dataIndex: 'NodeName',
      key: 'NodeName',
      width: 220,
      render: (v, r) => v || `#${r.RefId ?? '-'}`,
    },
    { title: 'Before', dataIndex: 'OldIsChecked', key: 'Old', width: 100, render: perm },
    { title: 'After', dataIndex: 'NewIsChecked', key: 'New', width: 100, render: perm },
    {
      title: 'Change',
      dataIndex: 'ChangeType',
      key: 'ChangeType',
      width: 90,
      filters: distinct('ChangeType'),
      onFilter: (v, r) => r.ChangeType === v,
    },
    {
      title: 'Source',
      dataIndex: 'Source',
      key: 'Source',
      width: 120,
      filters: distinct('Source'),
      onFilter: (v, r) => r.Source === v,
      render: (v) => {
        const s = SOURCE_TAG[v]
        return s ? (
          <Tooltip title={s.tip}>
            <Tag color={s.color}>{v}</Tag>
          </Tooltip>
        ) : (
          v || '-'
        )
      },
    },
  ]

  const handleExport = () => {
    if (!rows.length) {
      message.info('Nothing to export.')
      return
    }
    const label = (v) => (v === true ? 'Granted' : v === false ? 'Revoked' : '')
    const sheet = XLSX.utils.json_to_sheet(
      rows.map((r) => ({
        'Date & Time': fmtDateTime(r.ChangedOn),
        'Changed By (Ecode)': r.ChangedByEcode || '',
        'Changed By (Employee ID)': r.ChangedByEmployeeId ?? '',
        'IP Address': r.IpAddress || '',
        Role: r.RoleName || '',
        Level: r.NodeType || '',
        Permission: r.NodeName || '',
        Before: label(r.OldIsChecked),
        After: label(r.NewIsChecked),
        Change: r.ChangeType || '',
        Source: r.Source || '',
        'SQL Login': r.ChangedBySql || '',
        'User Agent': r.UserAgent || '',
      })),
    )
    const book = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(book, sheet, 'RBAC Changes')
    XLSX.writeFile(book, `RBAC_Change_History_${dayjs().format('DD-MMM-YY')}.xlsx`)
  }

  if (!allowed) {
    return (
      <Result
        status="403"
        title="Not allowed"
        subTitle="RBAC change history is available to IT Superadmin only."
      />
    )
  }

  return (
    <div style={{ padding: 16 }}>
      <Card>
        <Space style={{ width: '100%', justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <div>
            <Title level={4} style={{ margin: 0 }}>
              RBAC Change History
            </Title>
            <Text type="secondary">
              Who changed which permission — with employee ID, IP address, date and time.
            </Text>
          </div>
          <Space wrap>
            <Search
              placeholder="Changed by (ecode)"
              allowClear
              onSearch={(v) => setChangedBy(v || '')}
              style={{ width: 200 }}
            />
            <RangePicker
              format="DD-MMM-YY"
              value={range}
              onChange={(v) => setRange(v)}
              allowClear
            />
            <Button icon={<ReloadOutlined />} onClick={fetchData} loading={loading}>
              Refresh
            </Button>
            <Button icon={<DownloadOutlined />} onClick={handleExport} disabled={!rows.length}>
              Export
            </Button>
          </Space>
        </Space>

        <Table
          style={{ marginTop: 16 }}
          rowKey="RBACChangeId"
          columns={columns}
          dataSource={rows}
          loading={loading}
          size="small"
          scroll={{ x: 1400 }}
          pagination={{
            pageSize: 50,
            showSizeChanger: true,
            showTotal: (t) => `${t} changes`,
          }}
          locale={{
            emptyText: 'No permission changes recorded in this period.',
          }}
        />
      </Card>
    </div>
  )
}

export default RbacChangeHistory
