import Link from "next/link";
import { getSnapshot } from "@/lib/genrank";

export default function QuestionNav({ currentSlug }: { currentSlug?: string }) {
  const snapshot = getSnapshot();
  return (
    <nav className="qNav" aria-label="보험 카테고리 질문 7개">
      <ul>
        {snapshot.questions.map((question) => (
          <li key={question.slug}>
            <Link
              href={`/ranking/insurance/${question.slug}`}
              aria-current={currentSlug === question.slug ? "page" : undefined}
            >
              <span>{question.text}</span>
              <span className="qNavScore">{question.questionScore}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
