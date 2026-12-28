
import re


def extract_candidate_details(resume_text: str) -> dict:
    """
    Extract basic candidate information from resume text.
    """

    # Normalize text
    text = resume_text.strip()

    # ==========================================
    # EXTRACT EMAIL
    # ==========================================

    email_match = re.search(
        r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}",
        text
    )

    email = email_match.group(0) if email_match else None

    # ==========================================
    # EXTRACT PHONE NUMBER
    # ==========================================

    phone_match = re.search(
        r"(\+?\d[\d\s().-]{7,}\d)",
        text
    )

    phone = phone_match.group(0).strip() if phone_match else None

    # ==========================================
    # EXTRACT SKILLS
    # ==========================================

    known_skills = [
        "Python", "Java", "JavaScript", "TypeScript",
        "C", "C++", "C#", "SQL", "PostgreSQL",
        "MySQL", "HTML", "CSS", "React", "Next.js",
        "Node.js", "FastAPI", "Django", "Flask",
        "Git", "Docker", "AWS", "Azure",
        "Machine Learning", "Data Analysis",
        "Cybersecurity", "Linux"
    ]

    skills = []

    for skill in known_skills:
        pattern = r"(?<!\w)" + re.escape(skill) + r"(?!\w)"

        if re.search(pattern, text, re.IGNORECASE):
            skills.append(skill)

    # ==========================================
    # EXTRACT EDUCATION SECTION
    # ==========================================

    education = None

    education_match = re.search(
        r"(?:education|academic background)(.*?)(?=\n\s*(?:experience|work experience|skills|projects|certifications)\b|$)",
        text,
        re.IGNORECASE | re.DOTALL
    )

    if education_match:
        education = education_match.group(1).strip()

    # ==========================================
    # EXTRACT WORK EXPERIENCE SECTION
    # ==========================================

    experience = None

    experience_match = re.search(
        r"(?:work experience|professional experience|experience)(.*?)(?=\n\s*(?:education|skills|projects|certifications)\b|$)",
        text,
        re.IGNORECASE | re.DOTALL
    )

    if experience_match:
        experience = experience_match.group(1).strip()

    # ==========================================
    # EXTRACT PROJECTS SECTION
    # ==========================================

    projects = None

    projects_match = re.search(
        r"(?:projects|personal projects)(.*?)(?=\n\s*(?:education|experience|skills|certifications)\b|$)",
        text,
        re.IGNORECASE | re.DOTALL
    )

    if projects_match:
        projects = projects_match.group(1).strip()

    # ==========================================
    # RETURN STRUCTURED INFORMATION
    # ==========================================

    return {
        "email": email,
        "phone": phone,
        "skills": skills,
        "education": education,
        "experience": experience,
        "projects": projects
    }
