# Yeh file tamam AI agents ke output schemas, strict validation aur state transitions define karti hai
from typing import Any, Dict, List, Set  # Type annotations ke liye typing module

ALLOWED_ISSUE_TYPES: Set[str] = {  # Evidence issues ke valid categories
    "potential_duplicate",  # Mumkina duplicate record
    "potential_contradiction",  # Do bayanon mein takrao
    "missing_information",  # Zaroori maloomat ghaib hai
    "source_reliability_gap",  # Source ki tasdeeq baqi hai
    "timestamp_conflict",  # Waqt ka farq ya conflict
}  # Issue types set band

ALLOWED_PRIORITIES: Set[str] = {"low", "normal", "high", "urgent"}  # Task priority ke valid darjay
ALLOWED_TASK_ROLES: Set[str] = {"responder", "supervisor", "partner_user"}  # Task kis role ke liye hai
ALLOWED_APPROVAL_LEVELS: Set[str] = {"none", "supervisor", "two_person"}  # Approval level ki allowed values

# Backend par enforce hone wale valid lifecycle state transitions
CASE_TRANSITIONS: Dict[str, List[str]] = {  # Case status kis status mein ja sakta hai
    "submitted": ["under_review", "active", "closed"],  # Naya submitted case review, active ya close ho sakta hai
    "under_review": ["active", "awaiting_information", "resolved", "closed"],  # Review ke baad agle allowed states
    "active": ["awaiting_information", "under_review", "resolved", "closed"],  # Active case ke allowed transitions
    "awaiting_information": ["active", "under_review", "resolved", "closed"],  # Maloomat ka intezar wale case ke transitions
    "resolved": ["active", "closed"],  # Resolved case dobara khul sakta hai ya close ho sakta hai
    "closed": [],  # Closed case final state hai
}  # CASE_TRANSITIONS band

EVIDENCE_TRANSITIONS: Dict[str, List[str]] = {  # Evidence verification status rules
    "unreviewed": ["unverified", "under_verification", "verified", "contradicted", "rejected"],  # Unreviewed evidence ke transitions
    "unverified": ["under_verification", "verified", "contradicted", "rejected"],  # Unverified evidence ke transitions
    "under_verification": ["verified", "contradicted", "rejected", "unverified"],  # Jaanch ke dauran allowed states
    "verified": ["contradicted", "under_verification"],  # Verified evidence re-open ya contradict ho sakta hai
    "contradicted": ["under_verification", "verified", "rejected"],  # Contradicted evidence ke transitions
    "rejected": ["under_verification"],  # Rejected evidence sirf dubara jaanch mein ja sakta hai
}  # EVIDENCE_TRANSITIONS band

TASK_TRANSITIONS: Dict[str, List[str]] = {  # Verification task ke allowed transitions
    "proposed": ["pending_approval", "approved", "assigned", "in_progress", "rejected", "cancelled", "blocked"],  # Proposed task ke routes
    "pending_approval": ["approved", "rejected", "cancelled"],  # Approval ke intezar wale task ke routes
    "approved": ["assigned", "in_progress", "blocked", "cancelled"],  # Approved task assign ya shuru ho sakta hai
    "assigned": ["in_progress", "blocked", "completed", "cancelled"],  # Assigned task ke transitions
    "in_progress": ["blocked", "completed", "cancelled", "assigned"],  # Chaltay hue task ke transitions
    "blocked": ["in_progress", "assigned", "cancelled", "completed"],  # Ruke hue task ke transitions
    "completed": ["in_progress"],  # Completed task zaroorat par dubara open ho sakta hai
    "rejected": ["proposed"],  # Rejected task dobara propose ho sakta hai
    "cancelled": ["proposed"],  # Cancelled task dobara propose ho sakta hai
}  # TASK_TRANSITIONS band

REFERRAL_TRANSITIONS: Dict[str, List[str]] = {  # Partner institution referral ke transitions
    "submitted": ["under_review", "more_information_requested", "accepted_for_verification", "rejected", "closed"],  # Naye referral ke routes
    "under_review": ["more_information_requested", "accepted_for_verification", "rejected", "closed"],  # Review ke baad allowed states
    "more_information_requested": ["under_review", "accepted_for_verification", "rejected", "closed"],  # Extra info mangne ke baad routes
    "accepted_for_verification": ["under_review", "closed"],  # Accepted referral ke transitions
    "rejected": ["under_review", "closed"],  # Rejected referral ke transitions
    "closed": [],  # Closed referral final state hai
}  # REFERRAL_TRANSITIONS band

# LLM structured JSON outputs ke liye standard JSON schemas
INTAKE_JSON_SCHEMA: Dict[str, Any] = {  # Intake Agent ka JSON output structure
    "type": "object",  # Top-level object hona chahiye
    "properties": {  # Required fields ki definition
        "summary": {"type": "string"},  # Case narrative ka mukhtasir khulasa
        "extracted_fields": {  # Nikale gaye explicit fields ki list
            "type": "array",  # Array format
            "items": {  # Har extracted field object ka shape
                "type": "object",  # Object type
                "properties": {  # Field properties
                    "field_name": {"type": "string"},  # Field ka naam
                    "value": {"type": "string"},  # Field ki value
                    "source_text": {"type": "string"},  # Asal text quote
                    "source_reference": {"type": "string"},  # Kis record se liya gaya
                    "extraction_note": {"type": "string"},  # Extraction ki wazahat
                    "requires_human_review": {"type": "boolean"},  # Hamesha human review flag
                },  # Properties band
                "required": ["field_name", "value", "source_text", "source_reference", "extraction_note", "requires_human_review"],  # Lazmi keys
            },  # Items band
        },  # extracted_fields band
        "missing_fields": {"type": "array", "items": {"type": "string"}},  # Jo maloomat missing hai
        "ambiguities": {"type": "array", "items": {"type": "string"}},  # Jo baat wazeh nahi hai
        "source_references": {"type": "array", "items": {"type": "string"}},  # Source IDs list
        "limitations": {"type": "array", "items": {"type": "string"}},  # AI analysis ki hudood
    },  # Top properties band
    "required": ["summary", "extracted_fields", "missing_fields", "ambiguities", "source_references", "limitations"],  # Lazmi top keys
}  # INTAKE_JSON_SCHEMA band

EVIDENCE_JSON_SCHEMA: Dict[str, Any] = {  # Evidence Intelligence Agent ka JSON schema
    "type": "object",  # Top-level JSON object
    "properties": {  # Fields ki definition
        "summary": {"type": "string"},  # Evidence review ka khulasa
        "potential_duplicates": {"type": "array", "items": {"type": "object"}},  # Mumkina duplicate records
        "potential_contradictions": {"type": "array", "items": {"type": "object"}},  # Mumkina takrao wale bayanat
        "missing_information": {"type": "array", "items": {"type": "object"}},  # Missing source details
        "verification_questions": {"type": "array", "items": {"type": "string"}},  # Insaan ke liye sawalat
        "limitations": {"type": "array", "items": {"type": "string"}},  # Analysis limitations
    },  # Properties band
    "required": ["summary", "potential_duplicates", "potential_contradictions", "missing_information", "verification_questions", "limitations"],  # Lazmi keys
}  # EVIDENCE_JSON_SCHEMA band

PLANNING_JSON_SCHEMA: Dict[str, Any] = {  # Planning Agent ka JSON schema
    "type": "object",  # Top-level JSON object
    "properties": {  # Fields
        "summary": {"type": "string"},  # Plan ka khulasa
        "recommended_tasks": {"type": "array", "items": {"type": "object"}},  # Tajweez shuda tasks
        "unresolved_questions": {"type": "array", "items": {"type": "string"}},  # Hal na hone wale sawalat
        "limitations": {"type": "array", "items": {"type": "string"}},  # Plan ki hudood
    },  # Properties band
    "required": ["summary", "recommended_tasks", "unresolved_questions", "limitations"],  # Lazmi keys
}  # PLANNING_JSON_SCHEMA band

ATTACHMENT_JSON_SCHEMA: Dict[str, Any] = {  # Multimodal Attachment Inspector schema
    "type": "object",  # Object format
    "properties": {  # Properties
        "summary": {"type": "string"},  # Tasweer/PDF ka khulasa
        "observed_details": {"type": "array", "items": {"type": "string"}},  # Wazeh dikhne wali cheezein
        "extracted_text_snippets": {"type": "array", "items": {"type": "string"}},  # Parhne layak text
        "uncertainties": {"type": "array", "items": {"type": "string"}},  # Dhundhla ya ghair wazeh hissa
        "verification_questions": {"type": "array", "items": {"type": "string"}},  # Tasdeeq ke sawalat
        "limitations": {"type": "array", "items": {"type": "string"}},  # Hudood
        "requires_human_review": {"type": "boolean"},  # Human review lazmi hai
    },  # Properties band
    "required": ["summary", "observed_details", "extracted_text_snippets", "uncertainties", "verification_questions", "limitations", "requires_human_review"],  # Lazmi keys
}  # ATTACHMENT_JSON_SCHEMA band

COPILOT_JSON_SCHEMA: Dict[str, Any] = {  # Grounded Case Copilot schema
    "type": "object",  # Object format
    "properties": {  # Properties
        "answer": {"type": "string"},  # Grounded jawab
        "cited_record_ids": {"type": "array", "items": {"type": "string"}},  # Reference record IDs
        "explicit_unknowns": {"type": "array", "items": {"type": "string"}},  # Kya maloom nahi hai
        "suggested_next_checks": {"type": "array", "items": {"type": "string"}},  # Agle mahfooz checks
        "uncertainty_note": {"type": "string"},  # Uncertainty warning note
        "requires_human_review": {"type": "boolean"},  # Human review flag
    },  # Properties band
    "required": ["answer", "cited_record_ids", "explicit_unknowns", "suggested_next_checks", "uncertainty_note", "requires_human_review"],  # Lazmi keys
}  # COPILOT_JSON_SCHEMA band


class SchemaValidationError(ValueError):  # Custom error jab AI ka JSON output schema se match na kare
    pass  # Standard ValueError behavior inherit hota hai


def _str(val: Any, name: str, max_len: int, non_empty: bool = False) -> str:  # String length aur type validate karta hai
    if not isinstance(val, str):  # Agar string nahi hai
        raise SchemaValidationError(f"{name} string hona chahiye")  # Validation error uthao
    if non_empty and len(val.strip()) == 0:  # Agar khali string allow nahi hai
        raise SchemaValidationError(f"{name} khali nahi ho sakta")  # Error uthao
    if len(val) > max_len:  # Agar length limit se zyada ho
        raise SchemaValidationError(f"{name} max length {max_len} se bara hai")  # Error uthao
    return val  # Valid string wapas karo


def _str_list(val: Any, name: str, max_items: int, max_len: int) -> List[str]:  # Strings ki list validate karta hai
    if not isinstance(val, list):  # List type check karo
        raise SchemaValidationError(f"{name} list honi chahiye")  # Error uthao
    if len(val) > max_items:  # Maximum items check karo
        raise SchemaValidationError(f"{name} mein {max_items} se zyada items hain")  # Error uthao
    return [_str(item, f"{name}[]", max_len) for item in val]  # Har item validate karo


def validate_intake_output(data: Any) -> Dict[str, Any]:  # Intake Agent output validate karta hai
    if not isinstance(data, dict):  # Object type check
        raise SchemaValidationError("Intake output object hona chahiye")  # Error uthao
    raw_fields = data.get("extracted_fields")  # Extracted fields lo
    if not isinstance(raw_fields, list) or len(raw_fields) > 30:  # Max 30 fields check
        raise SchemaValidationError("extracted_fields valid list (max 30) honi chahiye")  # Error uthao
    fields: List[Dict[str, Any]] = []  # Clean fields list
    for idx, f in enumerate(raw_fields):  # Har field loop karo
        if not isinstance(f, dict):  # Field object check
            raise SchemaValidationError(f"extracted_fields[{idx}] object hona chahiye")  # Error uthao
        fields.append({  # Validated field add karo
            "field_name": _str(f.get("field_name"), "field_name", 120, True),  # Field naam
            "value": _str(f.get("value"), "value", 500),  # Field value
            "source_text": _str(f.get("source_text"), "source_text", 500),  # Quote text
            "source_reference": _str(f.get("source_reference"), "source_reference", 120),  # Source ref
            "extraction_note": _str(f.get("extraction_note"), "extraction_note", 400),  # Extraction ki wazahat
            "requires_human_review": True,  # Safety policy: har extracted field par insani jaanch lazmi hai
        })  # Field dict band
    return {  # Complete clean intake dict wapas karo
        "summary": _str(data.get("summary"), "summary", 1500, True),  # Summary
        "extracted_fields": fields,  # Clean fields
        "missing_fields": _str_list(data.get("missing_fields"), "missing_fields", 25, 250),  # Missing list
        "ambiguities": _str_list(data.get("ambiguities"), "ambiguities", 20, 350),  # Ambiguities list
        "source_references": _str_list(data.get("source_references"), "source_references", 30, 160),  # References list
        "limitations": _str_list(data.get("limitations"), "limitations", 15, 350),  # Limitations list
    }  # Return dict band


def _validate_evidence_issue(item: Any, name: str) -> Dict[str, Any]:  # Aik evidence issue object validate karta hai
    if not isinstance(item, dict):  # Object check
        raise SchemaValidationError(f"{name} object hona chahiye")  # Error uthao
    issue_type = item.get("issue_type")  # Issue category lo
    if issue_type not in ALLOWED_ISSUE_TYPES:  # Valid category check
        raise SchemaValidationError(f"{name}.issue_type valid nahi hai")  # Error uthao
    return {  # Validated issue dict
        "related_record_ids": _str_list(item.get("related_record_ids"), f"{name}.related_record_ids", 10, 100),  # Related IDs
        "issue_type": issue_type,  # Category
        "explanation": _str(item.get("explanation"), f"{name}.explanation", 600, True),  # Explanation
        "supporting_references": _str_list(item.get("supporting_references"), f"{name}.supporting_references", 12, 160),  # Refs
        "requires_human_review": True,  # Safety policy: hamesha True force karo
    }  # Return band


def validate_evidence_output(data: Any) -> Dict[str, Any]:  # Evidence Agent output validate karta hai
    if not isinstance(data, dict):  # Object check
        raise SchemaValidationError("Evidence output object hona chahiye")  # Error uthao
    dups = data.get("potential_duplicates")  # Duplicates list
    contras = data.get("potential_contradictions")  # Contradictions list
    missing = data.get("missing_information")  # Missing info list
    if not all(isinstance(x, list) and len(x) <= 15 for x in (dups, contras, missing)):  # Teeno lists max 15 check
        raise SchemaValidationError("Evidence issue lists max 15 items ki honi chahiye")  # Error uthao
    return {  # Validated evidence dict return karo
        "summary": _str(data.get("summary"), "summary", 1500, True),  # Summary
        "potential_duplicates": [_validate_evidence_issue(i, "potential_duplicates") for i in dups],  # Duplicates
        "potential_contradictions": [_validate_evidence_issue(i, "potential_contradictions") for i in contras],  # Contradictions
        "missing_information": [_validate_evidence_issue(i, "missing_information") for i in missing],  # Missing info
        "verification_questions": _str_list(data.get("verification_questions"), "verification_questions", 20, 350),  # Sawalat
        "limitations": _str_list(data.get("limitations"), "limitations", 15, 350),  # Hudood
    }  # Return band


def validate_planning_output(data: Any) -> Dict[str, Any]:  # Planning Agent output validate karta hai
    if not isinstance(data, dict):  # Object check
        raise SchemaValidationError("Planning output object hona chahiye")  # Error uthao
    raw_tasks = data.get("recommended_tasks")  # Tasks list lo
    if not isinstance(raw_tasks, list) or len(raw_tasks) > 12:  # Max 12 tasks check
        raise SchemaValidationError("recommended_tasks max 12 items ki list honi chahiye")  # Error uthao
    tasks: List[Dict[str, Any]] = []  # Clean tasks list
    for idx, t in enumerate(raw_tasks):  # Har task validate karo
        if not isinstance(t, dict):  # Object check
            raise SchemaValidationError(f"recommended_tasks[{idx}] object hona chahiye")  # Error uthao
        priority = t.get("priority")  # Priority check
        role = t.get("required_role")  # Role check
        approval = t.get("approval_level")  # Approval level check
        if priority not in ALLOWED_PRIORITIES:  # Valid priority check
            raise SchemaValidationError("priority valid nahi hai")  # Error uthao
        if role not in ALLOWED_TASK_ROLES:  # Valid role check
            raise SchemaValidationError("required_role valid nahi hai")  # Error uthao
        if approval not in ALLOWED_APPROVAL_LEVELS:  # Valid approval check
            raise SchemaValidationError("approval_level valid nahi hai")  # Error uthao
        tasks.append({  # Clean task dict add karo
            "title": _str(t.get("title"), "title", 200, True),  # Task title
            "description": _str(t.get("description"), "description", 600, True),  # Description
            "priority": priority,  # Priority level
            "priority_reason": _str(t.get("priority_reason"), "priority_reason", 400, True),  # Wajah
            "supporting_evidence_ids": _str_list(t.get("supporting_evidence_ids"), "supporting_evidence_ids", 15, 100),  # Evidence IDs
            "required_role": role,  # Required role
            "approval_level": approval,  # Approval level
            "completion_criteria": _str(t.get("completion_criteria"), "completion_criteria", 400, True),  # Criteria
            "requires_human_review": True,  # Safety policy: hamesha human review lazmi
        })  # Task band
    return {  # Validated planning dict return karo
        "summary": _str(data.get("summary"), "summary", 1500, True),  # Summary
        "recommended_tasks": tasks,  # Clean tasks
        "unresolved_questions": _str_list(data.get("unresolved_questions"), "unresolved_questions", 20, 350),  # Open questions
        "limitations": _str_list(data.get("limitations"), "limitations", 15, 350),  # Hudood
    }  # Return band


def validate_attachment_output(data: Any) -> Dict[str, Any]:  # Attachment Agent output validate karta hai
    if not isinstance(data, dict):  # Object check
        raise SchemaValidationError("Attachment output object hona chahiye")  # Error uthao
    return {  # Validated attachment dict wapas karo
        "summary": _str(data.get("summary"), "summary", 1200, True),  # Summary
        "observed_details": _str_list(data.get("observed_details"), "observed_details", 15, 400),  # Observed facts
        "extracted_text_snippets": _str_list(data.get("extracted_text_snippets"), "extracted_text_snippets", 15, 400),  # Readable text
        "uncertainties": _str_list(data.get("uncertainties"), "uncertainties", 15, 350),  # Uncertainties
        "verification_questions": _str_list(data.get("verification_questions"), "verification_questions", 12, 350),  # Questions
        "limitations": _str_list(data.get("limitations"), "limitations", 10, 350),  # Limitations
        "requires_human_review": True,  # Safety policy: hamesha True
    }  # Return band


def validate_copilot_output(data: Any) -> Dict[str, Any]:  # Case Copilot output validate karta hai
    if not isinstance(data, dict):  # Object check
        raise SchemaValidationError("Copilot output object hona chahiye")  # Error uthao
    return {  # Validated copilot dict wapas karo
        "answer": _str(data.get("answer"), "answer", 2500, True),  # Answer text
        "cited_record_ids": _str_list(data.get("cited_record_ids"), "cited_record_ids", 20, 120),  # Cited IDs
        "explicit_unknowns": _str_list(data.get("explicit_unknowns"), "explicit_unknowns", 12, 300),  # Unknowns
        "suggested_next_checks": _str_list(data.get("suggested_next_checks"), "suggested_next_checks", 8, 300),  # Next checks
        "uncertainty_note": _str(data.get("uncertainty_note"), "uncertainty_note", 500, True),  # Warning note
        "requires_human_review": True,  # Safety policy: hamesha True
    }  # Return band
