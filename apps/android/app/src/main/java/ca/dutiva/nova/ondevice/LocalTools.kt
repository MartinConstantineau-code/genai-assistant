package ca.dutiva.nova.ondevice

import com.google.ai.edge.litertlm.Tool
import com.google.ai.edge.litertlm.ToolParam
import com.google.ai.edge.litertlm.ToolSet
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * On-device toolset — annotated methods the local model can call while
 * generating, fully offline. Keep the set small: 2B-class models handle a
 * handful of tools reliably, not dozens.
 */
class LocalTools(
    private val onRemember: (String) -> Unit,
    private val onForget: (String) -> Unit,
) : ToolSet {

    @Tool(description = "Get the current date and time")
    fun getCurrentTime(): String {
        return SimpleDateFormat("EEEE, MMMM d, yyyy 'at' h:mm a", Locale.getDefault()).format(Date())
    }

    @Tool(description = "Evaluate a math expression with +, -, *, /, parentheses and decimals")
    fun calculate(
        @ToolParam(description = "The arithmetic expression, e.g. (3 + 4.5) * 2") expression: String
    ): String {
        return try {
            val result = evalExpr(expression)
            if (result == result.toLong().toDouble()) result.toLong().toString()
            else result.toString()
        } catch (e: Exception) {
            "error: invalid expression"
        }
    }

    @Tool(description = "Remember a fact about the user for future conversations")
    fun remember(
        @ToolParam(description = "The fact to remember, as a short phrase") fact: String
    ): String {
        onRemember(fact)
        return "remembered"
    }

    @Tool(description = "Forget a previously remembered fact about the user")
    fun forget(
        @ToolParam(description = "The fact or keyword to forget") query: String
    ): String {
        onForget(query)
        return "forgotten"
    }

    companion object {
        /** Minimal safe arithmetic evaluator — numbers and + - * / ( ) only. */
        fun evalExpr(expr: String): Double {
            val tokens = Regex("""\d+\.?\d*|[+\-*/()]""").findAll(expr).map { it.value }.toList()
            if (tokens.isEmpty() || tokens.joinToString("").length != expr.replace(" ", "").length) {
                throw IllegalArgumentException("bad tokens")
            }
            return Parser(tokens).parse()
        }

        private class Parser(private val tokens: List<String>) {
            private var pos = 0
            private fun peek() = tokens.getOrNull(pos)

            fun parse(): Double {
                val result = parseExpr()
                if (pos != tokens.size) throw IllegalArgumentException("trailing tokens")
                return result
            }

            private fun parseExpr(): Double {
                var v = parseTerm()
                while (peek() == "+" || peek() == "-") {
                    val op = tokens[pos++]
                    val rhs = parseTerm()
                    v = if (op == "+") v + rhs else v - rhs
                }
                return v
            }

            private fun parseTerm(): Double {
                var v = parseFactor()
                while (peek() == "*" || peek() == "/") {
                    val op = tokens[pos++]
                    val rhs = parseFactor()
                    v = if (op == "*") v * rhs else v / rhs
                }
                return v
            }

            private fun parseFactor(): Double {
                val t = tokens.getOrNull(pos++) ?: throw IllegalArgumentException("eof")
                return when {
                    t == "(" -> {
                        val v = parseExpr()
                        if (peek() != ")") throw IllegalArgumentException("missing )")
                        pos++
                        v
                    }
                    t == "-" -> -parseFactor()
                    t.toDoubleOrNull() != null -> t.toDouble()
                    else -> throw IllegalArgumentException("bad token $t")
                }
            }
        }
    }
}
