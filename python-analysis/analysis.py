#!/usr/bin/env python3
"""
AI-Powered Academic Insights Engine for SPMS
Uses Pandas & NumPy for explainable, data-driven academic performance analysis.
Strictly adheres to:
- No fake or hardcoded insights.
- Returns empty/insufficient data notice when records are lacking.
- Clear weak subject detection, MST1 vs MST2 comparison, attendance alerts, and suggestions.
"""

import sys
import json
import numpy as np
import pandas as pd

def analyze_student_performance(data):
    """
    Analyzes student academic records.
    Input `data` structure expected:
    {
        "student_name": str,
        "enrollment_number": str,
        "marks": [
            {"subject_name": str, "exam_type": "MST-1"|"MST-2", "marks_obtained": float, "max_marks": float}
        ],
        "attendance": [
            {"subject_name": str, "total_classes": int, "present_classes": int}
        ],
        "assignments": [
            {"title": str, "status": "submitted"|"evaluated"|"pending", "marks_obtained": float, "max_marks": float}
        ]
    }
    """
    marks_list = data.get("marks", [])
    attendance_list = data.get("attendance", [])
    assignments_list = data.get("assignments", [])

    has_marks = len(marks_list) > 0
    has_attendance = len(attendance_list) > 0
    has_assignments = len(assignments_list) > 0

    if not has_marks and not has_attendance and not has_assignments:
        return {
            "status": "insufficient_data",
            "message": "No academic records available yet. AI insights will automatically generate once attendance or marks are recorded.",
            "weak_subjects": [],
            "performance_trends": [],
            "attendance_analysis": {"overall_percentage": None, "shortage_alerts": []},
            "suggestions": ["No records have been entered for this student yet."],
            "summary": "No academic data available."
        }

    insights = {
        "status": "success",
        "weak_subjects": [],
        "performance_trends": [],
        "attendance_analysis": {
            "overall_percentage": None,
            "total_conducted": 0,
            "total_present": 0,
            "shortage_alerts": []
        },
        "suggestions": [],
        "summary": ""
    }

    # -------------------------------------------------------------
    # 1. Attendance Analysis (Formula: Total Present Across Subjects / Total Conducted Across Subjects * 100)
    # -------------------------------------------------------------
    if has_attendance:
        att_df = pd.DataFrame(attendance_list)
        # Ensure numeric types
        att_df["total_classes"] = pd.to_numeric(att_df["total_classes"], errors="coerce").fillna(0).astype(int)
        att_df["present_classes"] = pd.to_numeric(att_df["present_classes"], errors="coerce").fillna(0).astype(int)
        
        # Calculate subject-wise percentage
        att_df["percentage"] = np.where(
            att_df["total_classes"] > 0,
            np.round((att_df["present_classes"] / att_df["total_classes"]) * 100, 2),
            0.0
        )

        total_conducted = int(att_df["total_classes"].sum())
        total_present = int(att_df["present_classes"].sum())
        
        overall_att = 0.0
        if total_conducted > 0:
            overall_att = round((total_present / total_conducted) * 100, 2)

        insights["attendance_analysis"]["overall_percentage"] = overall_att
        insights["attendance_analysis"]["total_conducted"] = total_conducted
        insights["attendance_analysis"]["total_present"] = total_present

        # Identify attendance shortages (< 75%)
        shortage_df = att_df[att_df["percentage"] < 75.0]
        for _, row in shortage_df.iterrows():
            if row["total_classes"] > 0:
                shortage_info = {
                    "subject_name": row["subject_name"],
                    "percentage": float(row["percentage"]),
                    "present_classes": int(row["present_classes"]),
                    "total_classes": int(row["total_classes"])
                }
                insights["attendance_analysis"]["shortage_alerts"].append(shortage_info)
                insights["suggestions"].append(
                    f"Attendance in {row['subject_name']} is currently {row['percentage']}%, which is below the mandatory 75% requirement. Attend consecutive classes to restore minimum attendance."
                )

        if overall_att > 0 and overall_att < 75.0:
            insights["suggestions"].append(
                f"Overall attendance is critically low at {overall_att}%. Regular class attendance across all subjects is recommended."
            )
        elif overall_att >= 85.0:
            insights["suggestions"].append(
                f"Excellent attendance record ({overall_att}% overall). Maintain this regular discipline."
            )

    # -------------------------------------------------------------
    # 2. MST Marks & Weak Subject Detection & Trends
    # -------------------------------------------------------------
    if has_marks:
        marks_df = pd.DataFrame(marks_list)
        marks_df["marks_obtained"] = pd.to_numeric(marks_df["marks_obtained"], errors="coerce").fillna(0).astype(float)
        marks_df["max_marks"] = pd.to_numeric(marks_df["max_marks"], errors="coerce").fillna(40).astype(float)
        
        # Calculate percentage per mark entry
        marks_df["percentage"] = np.round((marks_df["marks_obtained"] / marks_df["max_marks"]) * 100, 2)

        # Subject-wise average performance
        subject_grouped = marks_df.groupby("subject_name").agg(
            avg_percentage=("percentage", "mean"),
            avg_obtained=("marks_obtained", "mean"),
            avg_max=("max_marks", "mean"),
            exam_count=("exam_type", "count")
        ).reset_index()

        # Weak subjects: average percentage < 50%
        weak_df = subject_grouped[subject_grouped["avg_percentage"] < 50.0]
        for _, row in weak_df.iterrows():
            weak_info = {
                "subject_name": row["subject_name"],
                "average_percentage": round(float(row["avg_percentage"]), 2),
                "average_marks": round(float(row["avg_obtained"]), 2),
                "average_max": round(float(row["avg_max"]), 2)
            }
            insights["weak_subjects"].append(weak_info)
            insights["suggestions"].append(
                f"Your performance in {row['subject_name']} is comparatively low (Average: {weak_info['average_marks']}/{weak_info['average_max']:.0f}, {weak_info['average_percentage']}%). Dedicated practice and conceptual review are advised."
            )

        # Performance Trend Analysis: Compare MST-1 vs MST-2
        subjects = marks_df["subject_name"].unique()
        for subj in subjects:
            subj_entries = marks_df[marks_df["subject_name"] == subj]
            mst1_rows = subj_entries[subj_entries["exam_type"] == "MST-1"]
            mst2_rows = subj_entries[subj_entries["exam_type"] == "MST-2"]

            if not mst1_rows.empty and not mst2_rows.empty:
                m1 = float(mst1_rows.iloc[0]["marks_obtained"])
                m2 = float(mst2_rows.iloc[0]["marks_obtained"])
                diff = round(m2 - m1, 2)

                if diff > 1.5:
                    trend = "Improving"
                    trend_desc = f"Improved by +{diff} marks from MST-1 ({m1}) to MST-2 ({m2})."
                elif diff < -1.5:
                    trend = "Declining"
                    trend_desc = f"Declined by {diff} marks from MST-1 ({m1}) to MST-2 ({m2}). Needs attention."
                    insights["suggestions"].append(
                        f"Performance in {subj} declined in MST-2 compared to MST-1. Review missed topics from recent units."
                    )
                else:
                    trend = "Stable"
                    trend_desc = f"Consistent performance between MST-1 ({m1}) and MST-2 ({m2})."

                insights["performance_trends"].append({
                    "subject_name": subj,
                    "mst1_marks": m1,
                    "mst2_marks": m2,
                    "difference": diff,
                    "trend": trend,
                    "description": trend_desc
                })

    # -------------------------------------------------------------
    # 3. Assignment Analysis
    # -------------------------------------------------------------
    if has_assignments:
        ass_df = pd.DataFrame(assignments_list)
        pending_count = len(ass_df[ass_df["status"] == "pending"])
        if pending_count > 0:
            insights["suggestions"].append(
                f"You have {pending_count} pending assignment(s) or submission(s). Submit them before deadlines to secure internal marks."
            )

    # -------------------------------------------------------------
    # 4. Academic Performance Summary Generation
    # -------------------------------------------------------------
    summary_parts = []
    
    if has_attendance and insights["attendance_analysis"]["overall_percentage"] is not None:
        ov = insights["attendance_analysis"]["overall_percentage"]
        summary_parts.append(f"Overall attendance stands at {ov}%.")
        if ov < 75.0:
            summary_parts.append("Attendance is below the required 75% threshold.")
        else:
            summary_parts.append("Attendance meets college eligibility criteria.")

    if has_marks:
        if len(insights["weak_subjects"]) > 0:
            weak_names = ", ".join([w["subject_name"] for w in insights["weak_subjects"]])
            summary_parts.append(f"Areas requiring improvement: {weak_names}.")
        else:
            summary_parts.append("Academic scores in evaluated subjects show satisfactory progress.")

        improving_count = sum(1 for t in insights["performance_trends"] if t["trend"] == "Improving")
        declining_count = sum(1 for t in insights["performance_trends"] if t["trend"] == "Declining")
        if improving_count > 0:
            summary_parts.append(f"Positive upward trend observed in {improving_count} subject(s).")
        if declining_count > 0:
            summary_parts.append(f"Downward trend detected in {declining_count} subject(s); immediate intervention advised.")

    if not summary_parts:
        summary_parts.append("Academic records are currently being collected.")

    insights["summary"] = " ".join(summary_parts)

    return insights


def main():
    try:
        if len(sys.argv) > 1 and sys.argv[1].strip():
            raw_input = sys.argv[1]
        else:
            raw_input = sys.stdin.read()

        if not raw_input or not raw_input.strip():
            result = {
                "status": "insufficient_data",
                "message": "No academic data provided for analysis."
            }
        else:
            payload = json.loads(raw_input)
            result = analyze_student_performance(payload)

        print(json.dumps(result, indent=2))
    except Exception as e:
        error_result = {
            "status": "error",
            "message": f"Analysis calculation error: {str(e)}"
        }
        print(json.dumps(error_result, indent=2))
        sys.exit(0)


if __name__ == "__main__":
    main()
