# Design: ADSP Service Metrics Reporting

## **Purpose**

The *Reports* area in TMW should allow a tenant to understand how its own applications are using ADSP services. Rather than expose every metric as raw technical data by default, the goal is to answer useful questions first, while still allowing technically inclined users to drill down into the underlying API metrics when needed.  Typical questions include:

- How much are we using this service?
- How much work was initiated and completed?
- Are failures occurring?
- How long is processing taking?
- Which configured resources are actually being used?
- Has usage increased or decreased over time?
- Which underlying API activity explains a summary value?

**This is tenant-scoped reporting only. Cross-tenant/platform analytics will be handled separately**.

## **Reporting model**

The tenant reporting experience should use a **summary → trend → drill-down** model.

Tenant Reports  
    ↓  
Select service  
    ↓  
See service summary  
    ↓  
View usage over time  
    ↓  
Drill into underlying API metrics

The user should not need to understand Value Service metric names in order to get useful information from the page. Raw API metrics remain available as supporting detail. The tenant begins by selecting the ADSP service they want to investigate.  For example:

**Reports**

Service  
\[ PDF ▼ \]

Available services should be limited to services for which tenant analytics are supported.  The selected service controls:

- which summary metrics are shown;
- which trends are available;
- which API metrics can be used for drill-down.

## **Service summary**

The primary view should show a small set of useful service-level metrics.  For example, the PDF service metric summary would look like this:

| **Metric** | **Value** |
| --- | --- |
| PDFs requested | 242 |
| PDFs generated | 235 |
| Failure attempts | 8 |
| Unreconciled work | 7 |
| Average generation time | 1.9s |
| Maximum generation time | 11.4s |
| Templates used | 6 |

These values are intended to answer normal usage questions without requiring the user to understand individual API endpoints. The summary metrics come primarily from the daily tenant/service rollup. However, not every metric applies to every service.

For example:

- PDF has meaningful initiated/completed/failure metrics.
- Form has started/submitted/duration metrics.
- Notification has generated/sent/failure metrics.
- Calendar may have activity and resource usage, but no meaningful success/failure rate.

The UI should only show summary values that make sense for the selected service. 

## **Reporting period**

The user should be able to choose the period being summarized.  For example:

#### Period

\[ August 1, 2026 \] to \[ August 31, 2026 \]

The summary values should reflect the entire selected period. Initially, date ranges are sufficient for the summary view because the rollup is daily. Sub-daily analysis belongs in the API metric drill-down.

## **Trends**

Summary metrics should also be viewable over time.  For example:

**PDFs generated**

| **Date** | **Count** |
| --- | --- |
|  | 210 |
|  | 198 |
|  | 241 |
|  | 13 |

The user may choose an interval appropriate to the reporting period, such as:

- daily;
- weekly;
- monthly.

The trend should use the same summary metric definitions as the headline values. For example, if the summary says:

PDFs generated: 6,842

the daily chart should show the individual daily generated counts whose total is 6,842.

## **Drill-down**

A summary metric should provide a way to inspect the underlying API metrics used to support or explain it.  For example:

PDFs generated:  235

View details

Selecting **View details** would open the lower-level metric view using the same:

- tenant;
- service;
- reporting period.

Where possible, it should also preselect the underlying relevant API metric. For example:

PDFs generated  
        ↓  
View details  
        ↓  
pdf-generated / related API metrics

The drill-down allows developers and technical users to answer questions such as:

- Which endpoint is contributing most of the traffic?
- Did response time change during a specific period?
- Was there an unusual spike in one API operation?
- What raw metric supports this summary?

## **API metric detail**

The API metric view is the detailed layer of tenant analytics. The user can:

- select one or more API metrics;
- select an aggregation interval;
- select a reporting period;
- view the resulting values over time.

Supported intervals can include: \[one\_minute, five\_minutes, hourly, daily, weekly, monthly\]

- For intervals shorter than one day, the period selector should include date and time.
- For daily, weekly and monthly intervals, date ranges are sufficient.

This view uses the existing Value Service metric APIs and materialized aggregate data.

## ** Metric naming**

API metric names currently reflect technical endpoint identifiers such as:

PATCH:/pdf/v1/templates/...:response-time

These names may initially be shown as returned by Value Service. Providing user-friendly names and grouping related API metrics is a separate usability enhancement. For example, a later enhancement might translate:

*POST:/pdf/v1/pdf:response-time* into *PDF generation response time*

This should not block the initial reporting capability.

---

## **8. Relationship between summary and API metrics**

Summary metrics and API metrics serve different purposes.

### **Summary metrics**

Answer:

What is happening with my use of the service?

Examples:

- work initiated;
- work completed;
- failure attempts;
- average duration;
- configured resources used.

### **API metrics**

Answer:

What detailed API activity explains it?

Examples:

- endpoint request count;
- endpoint response time;
- individual API operation volume.

The Reports page should therefore treat API metrics as drill-down information rather than presenting them as the primary tenant reporting experience.

## **Example user journey**

A tenant user wants to understand PDF usage. They:

1. Open **Reports**.
2. Select **PDF**.
3. Choose **August 2026**.
4. See:

PDFs requested          7,014  
PDFs generated          6,982  
Failure attempts           41  
Average generation time  1.8 s  
Templates used             12

1. Notice generation time increased during the middle of the month.
2. Open the generation-time trend.
3. Select the unusual period.
4. Choose **View details**.
5. See the relevant API response-time metrics for that period.

The user begins with a meaningful answer and only encounters technical metric identifiers if they deliberately drill into them.

## **Separate from platform analytics**

Tenant analytics and platform analytics are related but serve different audiences.

| **Tenant analytics** | **Platform analytics** |
| --- | --- |
| How is my tenant using ADSP? | How is ADSP being used across tenants? |
| Tenant scoped | Cross-tenant |
| Available to tenant users | Restricted to ADSP personnel |
| Service usage summaries | Adoption and platform trends |
| API drill-down useful | Raw API endpoints mostly irrelevant |
| Diagnostic and analytical | Product and strategic reporting |

The Reports area can eventually expose these as separate tabs:

Reports

\[ Tenant Analytics \] \[ Platform Analytics \]

The Platform Analytics tab should only be visible to users with the appropriate platform reporting role.

## **Design principles**

The tenant reporting experience should follow a few simple rules:

- Show useful answers before technical details.
- Let users drill down rather than forcing them to understand API metrics up front.
- Only show summary metrics that make sense for the selected service.
- Keep tenant reporting separate from cross-platform reporting.
- Preserve raw API metrics for users who need technical detail.
- Do not make friendly metric naming a prerequisite for the first usable version.
- Prefer a small, understandable summary over a giant metric picker.

The overall goal is:

Understand usage  
      ↓  
Spot something interesting  
      ↓  
Explore the trend  
      ↓  
Drill into technical detail
