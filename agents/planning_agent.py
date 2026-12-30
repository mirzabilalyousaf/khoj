# Yeh file KHOJ Planning Agent implement karti hai jo safe human verification tasks tajweez karta hai
import json  # Evidence summary JSON mein format karne ke liye
from typing import Any, Dict, Optional  # Type hints ke liye module

from .providers import LLMProvider, StructuredOutputRequest  # Provider interface
from .schemas import PLANNING_JSON_SCHEMA, validate_planning_output  # Planning schema aur validator

PLANNING_SYSTEM_INSTRUCTION = (  # Planning Agent ke strict governance rules
    "You are the KHOJ Planning Agent. Recommend lawful, non-invasive verification tasks for authorized human responders. "  # Qanooni aur safe actions
    "Cite supporting_evidence_ids accurately from the provided records. Specify approval_level (none, supervisor, or two_person for public advisories or sensitive shares). "  # Approval rules
    "Never recommend autonomous third-party contact or closing a case automatically. Always set requires_human_review to true."  # Auto-action mana hai
)  # Instruction band


def run_planning_agent(  # Evidence analysis ki bunyad par tasks plan karta hai
    provider: LLMProvider,  # Active LLM provider
    minimized_context: str,  # Case context JSON
    evidence_result: Optional[Dict[str, Any]] = None,  # Optional pichle Evidence Agent ka output
) -> Dict[str, Any]:  # Validated planning dictionary wapas karta hai
    ev_summary = json.dumps(evidence_result.get("summary") if evidence_result else "N/A")  # Evidence summary string banao
    ev_conflicts = json.dumps(evidence_result.get("potential_contradictions") if evidence_result else [])  # Conflicts JSON string banao
    prompt = (  # Detailed prompt tayar karo
        f"Propose prioritized verification tasks based on:\n{minimized_context}\n\n"  # Case data
        f"Evidence Assessment Summary:\n{ev_summary}\n"  # Evidence khulasa
        f"Contradictions:\n{ev_conflicts}"  # Flagged conflicts
    )  # Prompt band
    request = StructuredOutputRequest(  # Request object banao
        agent_name="planning_agent",  # Agent identifier
        system_instruction=PLANNING_SYSTEM_INSTRUCTION,  # Governance instructions
        prompt=prompt,  # Combined prompt
        validator=validate_planning_output,  # Strict schema validator
        json_schema=PLANNING_JSON_SCHEMA,  # Expected JSON schema
    )  # Request band
    return provider.generate_structured_output(request)  # Validated task recommendations wapas bhejo
