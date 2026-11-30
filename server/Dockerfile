FROM maven:3.9.11-eclipse-temurin-21 AS build
WORKDIR /workspace
COPY pom.xml .
COPY src src
RUN mvn -B package -DskipTests

FROM eclipse-temurin:21-jre-jammy
RUN apt-get update && apt-get install -y --no-install-recommends curl && rm -rf /var/lib/apt/lists/*
RUN useradd --system --uid 10001 --create-home printle
WORKDIR /app
COPY --from=build /workspace/target/printle-server-*.jar app.jar
RUN mkdir -p /var/lib/printle/jobs && chown -R printle:printle /var/lib/printle
USER printle
EXPOSE 8080
ENV JAVA_OPTS="-Xmx256m -XX:+UseSerialGC -Xss512k -XX:ReservedCodeCacheSize=32m -XX:TieredStopAtLevel=1 -XX:MaxMetaspaceSize=128m"
# Tested with 4 people uploading 22 MB PDFs at once; 128 MB ran out of memory. Override JAVA_OPTS for larger installs.
ENTRYPOINT ["sh", "-c", "exec java $JAVA_OPTS -jar /app/app.jar"]
