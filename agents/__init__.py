# Yeh file KHOJ ke dedicated Python AI Agents package ki main exports define karti hai
from .attachment_agent import run_attachment_agent  # Multimodal attachment inspector agent
from .consensus_agent import compare_evidence_passes, run_consensus_agent  # Dual-model consensus cross-check agent
from .copilot_agent import run_copilot_agent  # Grounded case Q&A copilot agent
from .evidence_agent import run_evidence_agent  # Evidence intelligence aur conflict detection agent
from .intake_agent import run_intake_agent  # Structured intake extraction agent
from .orchestrator import run_agent_workflow, run_attachment_analysis, run_case_copilot  # Main multi-agent state-graph orchestrator
from .planning_agent import run_planning_agent  # Human-supervised verification planning agent
from .providers import DeepSeekProvider, GeminiProvider, LLMProvider, ProviderError, create_provider, get_model_catalog  # LLM providers aur catalog

__all__ = [  # Public package exports ki explicit list
    "run_intake_agent",  # Intake agent function
    "run_evidence_agent",  # Evidence agent function
    "run_consensus_agent",  # Consensus agent function
    "compare_evidence_passes",  # Dual-model diff helper
    "run_planning_agent",  # Planning agent function
    "run_attachment_agent",  # Attachment agent function
    "run_copilot_agent",  # Copilot agent function
    "run_agent_workflow",  # Full pipeline runner
    "run_attachment_analysis",  # Attachment pipeline runner
    "run_case_copilot",  # Copilot pipeline runner
    "LLMProvider",  # Provider base interface
    "GeminiProvider",  # Gemini adapter
    "DeepSeekProvider",  # DeepSeek adapter
    "ProviderError",  # Error class
    "create_provider",  # Provider factory
    "get_model_catalog",  # Model catalog helper
]  # Exports list band
