/* Demo data: Northwind Outdoor Co. is a made-up brand. All IDs, videos and URLs are fictional. */
(function (root) {
  'use strict';
  const C = 'Northwind Spring Trail 2027', A = 'NW Spring - Awareness', B = 'NW Spring - Consideration';
  const base = { 'Campaign': C, 'Campaign Goal': 'awareness', 'IO Start': '03/01/2027', 'IO End': '05/31/2027', 'Geo IDs': '2840', 'Status': '' };
  const ioA = { 'Insertion Order': A, 'IO KPI': 'CPM', 'IO KPI Value': '12', 'IO Budget': '125000' };
  const ioB = { 'Insertion Order': B, 'IO KPI': 'CPC', 'IO KPI Value': '1.8', 'IO Budget': '40000' };
  const yt = { 'Display URL': 'northwind.example', 'Landing Page URL': 'https://www.northwind.example/spring' };
  const rows = [
    Object.assign({}, base, ioA, yt, { 'Line Item': 'NW_YT_Instream_A25-54', 'Channel': 'YouTube', 'YouTube Format': 'In-stream', 'Start': '03/01/2027', 'End': '05/31/2027', 'Budget': '30000', 'Bid Strategy': 'Target CPM', 'Bid': '11', 'Frequency': '3 per 7 days', 'Video ID': 'NWdemoTrail1', 'Ad Name': 'Trail Ready 30s', 'Headline': 'Trail ready', 'Call to Action': 'Shop now', 'Business Name': 'Northwind Outdoor Co.', 'Logo Asset ID': '880011', 'YouTube Keywords': 'trail running; hiking boots; day hikes', 'YouTube Negative Keywords': 'boot camp' }),
    Object.assign({}, base, ioA, yt, { 'Line Item': 'NW_YT_Bumper_A18-34', 'Channel': 'YouTube', 'YouTube Format': 'Bumper', 'Start': '03/15/2027', 'End': '05/31/2027', 'Budget': '12000', 'Bid Strategy': 'Target CPM', 'Bid': '8', 'Frequency': '5 per 7 days', 'Video ID': 'NWdemoBump06', 'Ad Name': 'Trail Ready 6s', 'Call to Action': 'Explore the collection' }),
    Object.assign({}, base, ioA, { 'Line Item': 'NW_CTV_Sports_&_Outdoors', 'Channel': 'CTV', 'Start': '03/01/2027', 'End': '05/31/2027', 'Budget': '40000', 'Bid Strategy': 'Fixed', 'Bid': '32', 'Frequency': '4 per 7 days', 'Audience IDs': '4100231', 'Inventory Source IDs': 'e:1; e:5', 'Language IDs': '1000', 'Verification Vendor': 'Integral Ad Science' }),
    Object.assign({}, base, ioA, { 'Line Item': 'NW_CTV_Streaming_Prime', 'Channel': 'CTV', 'Start': '04/01/2027', 'End': '05/31/2027', 'Budget': '25000', 'Bid Strategy': 'Fixed', 'Bid': '28', 'Frequency': '3 per 7 days', 'Inventory Source IDs': 'e:1; d:5550123' }),
    Object.assign({}, base, ioB, { 'Line Item': 'NW_Display_Prospecting', 'Channel': 'Display', 'Start': '03/01/2027', 'End': '05/31/2027', 'Budget': '18000', 'Bid Strategy': 'Maximize', 'Bid': '', 'Frequency': '6 per 7 days', 'Inventory Source IDs': 'e:1; e:3', 'Site Exclude URLs': 'cheapclicks.example; spammy-news.example', 'Content Labels Exclude': 'MA' }),
    Object.assign({}, base, ioB, { 'Line Item': 'NW_Display_Retargeting', 'Channel': 'Display', 'Start': '03/01/2027', 'End': '05/31/2027', 'Budget': '9000', 'Bid Strategy': 'Fixed', 'Bid': '6.5', 'Frequency': '10 per 7 days', 'Audience IDs': '4100877', 'Inventory Source IDs': 'e:1' }),
    Object.assign({}, base, ioB, { 'Line Item': 'NW_OLV_Outdoor_Sites', 'Channel': 'Video', 'Start': '03/15/2027', 'End': '05/15/2027', 'Budget': '14000', 'Bid Strategy': 'Fixed', 'Bid': '16', 'Frequency': '3 per 7 days', 'Inventory Source IDs': 'e:1; e:5' })
  ];
  const plan = rows.map(r => { const o = {}; root.SDF.PLAN_HEADER.forEach(h => { o[h] = r[h] == null ? '' : r[h]; }); return o; });

  // A made-up "current DV360 setup" for the same advertiser, as a Line Item export.
  const li = (o) => Object.assign({ 'Pacing': 'Flight', 'Pacing Rate': 'Even', 'Budget Type': 'Amount', 'Conversion Counting Type': 'Count all', 'Conversion Counting Pct': '100', 'Contains EU Political Ads': 'No', 'Geography Targeting - Include': '2840;' }, o);
  const disp = (o) => li(Object.assign({ 'Bid Strategy Do Not Exceed': '0', 'Inventory Source Targeting - Authorized Seller Options': 'Authorized Direct Sellers And Resellers', 'Inventory Source Targeting - Target New Exchanges': 'False' }, o));
  const live = [
    li({ 'Line Item Id': '81000001', 'Io Id': '70000101', 'Io Name': A, 'Type': 'TrueView', 'Subtype': 'View', 'Name': 'NW_YT_Instream_A25-54', 'Timestamp': '1765390011', 'Status': 'Active', 'Start Date': '03/01/2027', 'End Date': '05/31/2027', 'Budget Amount': '25000', 'Frequency Enabled': 'TRUE', 'Frequency Exposures': '3', 'Frequency Period': 'Days', 'Frequency Amount': '7', 'TrueView View Frequency Enabled': 'FALSE', 'TrueView Bid Strategy Type': 'Target CPM', 'TrueView Bid Strategy Value': '11' }),
    disp({ 'Line Item Id': '81000002', 'Io Id': '70000101', 'Io Name': A, 'Type': 'Video', 'Subtype': 'Over The Top', 'Name': 'NW CTV Sports & Outdoors', 'Timestamp': '1765390022', 'Status': 'Active', 'Start Date': '03/01/2027', 'End Date': '04/30/2027', 'Budget Amount': '40000', 'Pacing Amount': '40000', 'Frequency Enabled': 'TRUE', 'Frequency Exposures': '4', 'Frequency Period': 'Days', 'Frequency Amount': '7', 'Bid Strategy Type': 'Fixed', 'Bid Strategy Value': '32', 'Audience Targeting - Include': '(4100231;);', 'Inventory Source Targeting - Include': 'e:1;e:5;' }),
    disp({ 'Line Item Id': '81000003', 'Io Id': '70000102', 'Io Name': B, 'Type': 'Display', 'Subtype': 'Simple', 'Name': 'NW_Display_Prospecting', 'Timestamp': '1765390033', 'Status': 'Active', 'Start Date': '03/01/2027', 'End Date': '05/31/2027', 'Budget Amount': '18000', 'Pacing Amount': '18000', 'Frequency Enabled': 'TRUE', 'Frequency Exposures': '6', 'Frequency Period': 'Days', 'Frequency Amount': '7', 'Bid Strategy Type': 'Maximize', 'Bid Strategy Unit': 'CPC', 'Apply Floor Price For Deals': 'FALSE', 'Inventory Source Targeting - Include': 'e:1;e:3;', 'Site Targeting - Exclude': 'cheapclicks.example;spammy-news.example;', 'Digital Content Labels - Exclude': 'MA;' }),
    disp({ 'Line Item Id': '81000004', 'Io Id': '70000102', 'Io Name': B, 'Type': 'Display', 'Subtype': 'Simple', 'Name': 'NW_Display_Retargeting', 'Timestamp': '1765390044', 'Status': 'Active', 'Start Date': '03/01/2027', 'End Date': '05/31/2027', 'Budget Amount': '9000', 'Pacing Amount': '9000', 'Frequency Enabled': 'TRUE', 'Frequency Exposures': '10', 'Frequency Period': 'Days', 'Frequency Amount': '7', 'Bid Strategy Type': 'Fixed', 'Bid Strategy Value': '6', 'Audience Targeting - Include': '(4100877;);', 'Inventory Source Targeting - Include': 'e:1;' }),
    disp({ 'Line Item Id': '81000005', 'Io Id': '70000102', 'Io Name': B, 'Type': 'Display', 'Subtype': 'Simple', 'Name': 'NW_Display_Holiday_Remnant', 'Timestamp': '1765390055', 'Status': 'Active', 'Start Date': '11/15/2026', 'End Date': '01/15/2027', 'Budget Amount': '7500', 'Pacing Amount': '7500', 'Frequency Enabled': 'FALSE', 'Bid Strategy Type': 'Fixed', 'Bid Strategy Value': '4', 'Inventory Source Targeting - Include': 'e:1;' })
  ];
  root.DEMO = {
    planCsv: root.SDF.toCsv(root.SDF.PLAN_HEADER, plan),
    liveFiles: [{ name: 'Northwind-current-SDF-LineItems.csv', text: root.SDF.toCsv(root.SDF.COLS.li, live) }],
    settings: { advertiserId: '1234567' }
  };
})(typeof window !== 'undefined' ? window : globalThis);
